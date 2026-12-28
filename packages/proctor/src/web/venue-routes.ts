// 학회·저널의 API (../vault/venues.ts). 쓰기는 모두 추적 쓰기.
//   GET    /api/venues                 {venues, projects: [{name, title, targets}]}
//   POST   /api/venues                 {name, kind, url?}
//   POST   /api/venues                 {preset}  유명한 학회를 날짜까지 (../vault/venue-presets.ts)
//   POST   /api/venues/<v>/check       공식 사이트에서 확인 (venue-checks.ts). 결과는 VenueCheck
//   DELETE /api/venues/<v>             볼트의 .trash/로 옮기고, 묶은 프로젝트들의 target:에서도 뺌
//   POST   /api/venues/<v>/dates       {name, date, end?, note?}
//   DELETE /api/venues/<v>/dates       {name, date, end?, note?}  화면이 읽은 그 날짜
//   POST   /api/venues/<v>/projects    {project}  그 프로젝트의 _project.md target:에 더함
//   DELETE /api/venues/<v>/projects    {project}
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { isNewProjectName } from "../vault/new-project.ts";
import { PROJECT_FILE, projectDir } from "../vault/paths.ts";
import { addTarget, listProjects, removeTarget } from "../vault/project.ts";
import { isSafeProjectName } from "../vault/project-view.ts";
import {
	contentHash,
	createFile,
	editFile,
	readCurrent,
	trashIfUnchanged,
	type WriteResult,
} from "../vault/tracked-write.ts";
import { VENUE_PRESETS } from "../vault/venue-presets.ts";
import {
	addCheckedDates,
	addVenueDate,
	listVenues,
	newVenue,
	removeVenueDate,
	type Venue,
	type VenueDate,
	venuePath,
} from "../vault/venues.ts";
import { readJson, sendJson, stringField } from "./http.ts";
import { sendWriteResult } from "./project-routes.ts";
import type { VenueCheck, VenueChecks } from "./venue-checks.ts";

/** 학회 화면의 데이터. */
export interface VenuesView {
	venues: Venue[];
	projects: { name: string; title: string; targets: string[] }[];
	/** 학회 이름마다 공식 사이트를 마지막으로 확인한 결과 */
	checks: Record<string, VenueCheck>;
}

/** /api/venues... */
export async function handleVenues(
	request: IncomingMessage,
	response: ServerResponse,
	path: string,
	context: { vaultRoot: string; ledgerPath: string; checks: VenueChecks },
): Promise<void> {
	const { vaultRoot, ledgerPath, checks } = context;
	const [encoded, part] = path.slice("/api/venues".length).split("/").slice(1);
	const send = (result: WriteResult) => sendWriteResult(response, result, 200);
	if (encoded === undefined) {
		if (request.method === "GET") {
			const [venues, projects, checked] = await Promise.all([
				listVenues(vaultRoot),
				listProjects(vaultRoot),
				checks.view(),
			]);
			const view: VenuesView = {
				venues,
				projects: projects.map(({ name, title, targets }) => ({ name, title, targets })),
				checks: checked,
			};
			return sendJson(response, 200, view);
		}
		if (request.method !== "POST") return sendJson(response, 404, { error: "not found" });
		const body = await readJson(request);
		const preset = VENUE_PRESETS.find((candidate) => candidate.name === body.preset);
		if (preset !== undefined) {
			const empty = newVenue(preset);
			const { name, dates, checked } = preset;
			const text =
				empty === undefined || checked === undefined ? empty : addCheckedDates(name, empty, dates, checked);
			if (text === undefined) return sendJson(response, 400, { error: "bad venue" });
			return sendWriteResult(response, await createFile(venuePath(vaultRoot, name), text, ledgerPath), 201);
		}
		const name = (stringField(body, "name") ?? "").trim().normalize("NFC");
		const kind = body.kind === "journal" ? "journal" : "conference";
		const text = newVenue({ name, kind, url: (stringField(body, "url") ?? "").trim() });
		if (text === undefined) return sendJson(response, 400, { error: "bad venue" });
		return sendWriteResult(response, await createFile(venuePath(vaultRoot, name), text, ledgerPath), 201);
	}
	const venue = decodeURIComponent(encoded);
	// 파일 이름이 되므로 경로를 벗어나지 못하게
	if (!isNewProjectName(venue)) return sendJson(response, 400, { error: "bad venue" });
	const file = venuePath(vaultRoot, venue);
	const body = await readJson(request);
	switch (`${request.method} ${part ?? ""}`) {
		case "DELETE ": {
			const current = await readCurrent(file);
			if (current === undefined) return sendJson(response, 404, { error: "not found" });
			const trashed = await trashIfUnchanged(vaultRoot, file, contentHash(current), ledgerPath);
			if (trashed.kind === "ok") {
				// 남겨 두면 프로젝트에 "파일이 없는 학회"가 생긴다
				for (const { name, targets } of await listProjects(vaultRoot)) {
					if (!targets.includes(venue)) continue;
					const projectFile = join(projectDir(vaultRoot, name), PROJECT_FILE);
					await editFile(projectFile, (text) => removeTarget(text, venue), ledgerPath);
				}
			}
			return send(trashed);
		}
		case "POST dates": {
			const added = dateOf(body);
			// 날짜가 틀린 것과 그사이 파일이 바뀐 것을 가른다
			if (addVenueDate("x", "---\ndeadlines: []\n---\n", added) === undefined)
				return sendJson(response, 400, { error: "bad date" });
			return send(await editFile(file, (text) => addVenueDate(venue, text, added), ledgerPath));
		}
		case "POST check": {
			const check = await checks.check(venue);
			return check === undefined ? sendJson(response, 404, { error: "not found" }) : sendJson(response, 200, check);
		}
		case "DELETE dates":
			return send(await editFile(file, (text) => removeVenueDate(venue, text, dateOf(body)), ledgerPath));
		case "POST projects":
		case "DELETE projects": {
			const project = stringField(body, "project") ?? "";
			if (!isSafeProjectName(project)) return sendJson(response, 400, { error: "bad project name" });
			const change = request.method === "POST" ? addTarget : removeTarget;
			const projectFile = join(projectDir(vaultRoot, project), PROJECT_FILE);
			return send(await editFile(projectFile, (text) => change(text, venue), ledgerPath));
		}
		default:
			return sendJson(response, 404, { error: "not found" });
	}
}

function dateOf(body: Record<string, unknown>): VenueDate {
	return {
		name: stringField(body, "name") ?? "",
		date: stringField(body, "date") ?? "",
		end: stringField(body, "end"),
		note: stringField(body, "note"),
	};
}
