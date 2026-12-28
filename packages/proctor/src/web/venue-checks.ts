// 학회 공식 사이트 읽기: 하루 한 번 저절로(설정에서 끔), 또는 화면의 [공식 사이트에서 확인]. 밖으로 가는 것은 그 주소를 여는
// GET 요청뿐이다. 날짜 뽑기는 ../vault/venue-page.ts, 파일을 고치는 규칙은 ../vault/venue-update.ts.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import { dirname, join } from "node:path";
import { t } from "../language.ts";
import { dataFolder } from "../old-names.ts";
import { localDate } from "../vault/today.ts";
import { editFile } from "../vault/tracked-write.ts";
import { type PageDate, readVenuePage } from "../vault/venue-page.ts";
import { presetFor } from "../vault/venue-presets.ts";
import { type DateChange, type OfficialDates, updateVenue, type VenueUpdate } from "../vault/venue-update.ts";
import { listVenues, type Venue, venuePath } from "../vault/venues.ts";

/** 학회 하나를 마지막으로 확인한 결과. */
export interface VenueCheck {
	/** ISO 시각 */
	at: string;
	/** ok = 날짜를 읽음, nothing = 페이지에 알아볼 날짜가 없음, failed = 페이지를 열지 못함 */
	status: "ok" | "nothing" | "failed";
	/** failed일 때 까닭 */
	detail?: string;
	/** 최근에 Proctor가 바꾼 날짜 (새 것부터) */
	changes: (DateChange & { at: string })[];
	differs: DateChange[];
}

type Saved = VenueCheck & { official: OfficialDates };

export interface VenueCheckOptions {
	vaultRoot: string;
	ledgerPath: string;
	statePath: string;
	/** 시험에서 바꿔 끼운다 */
	fetch?: typeof fetch;
}

/** 확인한 결과를 둘 자리. */
export function defaultVenueChecksPath(): string {
	return join(dataFolder(), "venue-checks.json");
}

const DUE_MS = 20 * 60 * 60 * 1000;
const LOOK_MS = 60 * 60 * 1000;
const KEPT_CHANGES = 5;

/** 학회 확인을 한 번에 하나씩 돌린다. */
export class VenueChecks {
	/** 켠 뒤 연 페이지 수 */
	sent = 0;
	readonly options: VenueCheckOptions;
	#queue: Promise<unknown> = Promise.resolve();

	constructor(options: VenueCheckOptions) {
		this.options = options;
	}

	/** 학회마다 마지막 결과. */
	async view(): Promise<Record<string, VenueCheck>> {
		const saved = Object.entries(await this.#read());
		return Object.fromEntries(saved.map(([name, { official: _official, ...check }]) => [name, check]));
	}

	/** 연구원님이 눌러서 하나를 확인한다. 그런 학회가 없으면 undefined. */
	async check(name: string): Promise<VenueCheck | undefined> {
		const venue = (await listVenues(this.options.vaultRoot)).find((candidate) => candidate.name === name);
		return venue === undefined ? undefined : this.#enqueue(() => this.#check(venue, true));
	}

	/** 하루가 지난 학회를 모두 확인한다. 저널과 끝난 학회는 빼고. */
	async checkDue(now: Date): Promise<void> {
		const saved = await this.#read();
		for (const venue of await listVenues(this.options.vaultRoot)) {
			const last = saved[venue.name]?.at;
			if (last !== undefined && now.getTime() - Date.parse(last) < DUE_MS) continue;
			if (venue.kind === "journal" || pagesOf(venue).length === 0 || isOver(venue, localDate(now))) continue;
			await this.#enqueue(() => this.#check(venue, false));
		}
	}

	/** 켤 때와 그 뒤 한 시간마다 확인할 것이 있는지 본다. 멈추는 함수를 돌려준다. */
	schedule(onError: (error: unknown) => void): () => void {
		const look = () => void this.checkDue(new Date()).catch(onError);
		look();
		const timer = setInterval(look, LOOK_MS);
		timer.unref();
		return () => clearInterval(timer);
	}

	#enqueue<T>(job: () => Promise<T>): Promise<T> {
		const result = this.#queue.then(job);
		this.#queue = result.catch(() => undefined);
		return result;
	}

	async #check(venue: Venue, asked: boolean): Promise<VenueCheck> {
		const { vaultRoot, ledgerPath } = this.options;
		const now = new Date();
		const last = (await this.#read())[venue.name];
		const { dates, failure } = await this.#readSite(venue);
		let update: VenueUpdate | undefined;
		// 읽지 못했어도 눌렀을 때는 목록의 날짜를 채운다
		if (dates.length > 0 || asked) {
			await editFile(
				venuePath(vaultRoot, venue.name),
				(text) => {
					update = updateVenue(venue.name, text, dates, last?.official ?? {}, { today: localDate(now), asked });
					return update.text;
				},
				ledgerPath,
			);
		}
		const at = now.toISOString();
		const check: Saved = {
			at,
			status: dates.length > 0 ? "ok" : failure === undefined ? "nothing" : "failed",
			detail: dates.length > 0 ? undefined : failure,
			changes: [...(update?.changes ?? []).map((change) => ({ ...change, at })), ...(last?.changes ?? [])].slice(
				0,
				KEPT_CHANGES,
			),
			differs: update?.differs ?? last?.differs ?? [],
			official: update?.official ?? last?.official ?? {},
		};
		await this.#write({ ...(await this.#read()), [venue.name]: check });
		const { official: _official, ...shown } = check;
		return shown;
	}

	/** 날짜가 나오는 첫 주소. 논문 마감이 없으면 그 사이트의 "Dates"·"Call for Papers" 쪽도 몇 장 본다. */
	async #readSite(venue: Venue): Promise<{ dates: PageDate[]; failure: string | undefined }> {
		let failure: string | undefined;
		let opened = false;
		for (const url of pagesOf(venue)) {
			try {
				const first = await this.#open(url);
				opened = true;
				const year = yearOf(venue);
				let dates = isEdition(first, year) ? readVenuePage(first.html) : [];
				if (!dates.some((date) => date.kind === "paper")) {
					for (const link of dateLinks(first)) {
						const page = await this.#open(link).catch(() => undefined);
						if (page !== undefined && isEdition(page, year)) dates = merge(dates, readVenuePage(page.html));
					}
				}
				if (dates.length > 0) return { dates, failure: undefined };
			} catch (error) {
				failure ??= error instanceof Error ? error.message : String(error);
			}
		}
		// 날짜 쪽이 아직 없어도(404) 사이트가 열렸으면 읽지 못한 것이 아니라 날짜가 없는 것이다
		return { dates: [], failure: opened ? undefined : failure };
	}

	async #open(url: string): Promise<Page> {
		let next = url;
		for (let hop = 0; hop < 5; hop++) {
			if (!isPublicAddress(next)) throw new Error(t`공개된 웹 주소가 아님`);
			this.sent++;
			const response = await (this.options.fetch ?? fetch)(next, {
				redirect: "manual",
				signal: AbortSignal.timeout(20_000),
				headers: { "user-agent": "Mozilla/5.0 (compatible; venue-dates/1.0)", accept: "text/html" },
			});
			const location = response.headers.get("location");
			if (response.status >= 300 && response.status < 400 && location !== null) {
				next = new URL(location, next).href;
				continue;
			}
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			return { url: next, html: await readText(response) };
		}
		throw new Error(t`주소가 계속 옮겨감`);
	}

	async #read(): Promise<Record<string, Saved>> {
		try {
			return JSON.parse(await readFile(this.options.statePath, "utf8")) as Record<string, Saved>;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
			throw error;
		}
	}

	async #write(saved: Record<string, Saved>): Promise<void> {
		const { statePath } = this.options;
		await mkdir(dirname(statePath), { recursive: true });
		await writeFile(`${statePath}.tmp`, `${JSON.stringify(saved, null, "\t")}\n`);
		await rename(`${statePath}.tmp`, statePath);
	}
}

interface Page {
	url: string;
	html: string;
}

const MAX_CHARS = 3_000_000;

async function readText(response: Response): Promise<string> {
	let text = "";
	if (response.body === null) return text;
	const decoder = new TextDecoder();
	for await (const chunk of response.body) {
		text += decoder.decode(chunk as Uint8Array, { stream: true });
		if (text.length > MAX_CHARS) throw new Error(t`페이지가 너무 큼`);
	}
	return text;
}

/** 읽을 주소: 목록에 있는 학회는 날짜가 적힌 쪽을 먼저, 다음이 파일에 적힌 주소. */
function pagesOf(venue: Venue): string[] {
	const preset = presetFor(venue.name);
	return [...new Set([preset?.datesUrl ?? preset?.url, venue.url])].filter((url) => url !== undefined);
}

/** 몇 년도 학회인가. 이름에도 목록에도 없으면 undefined. */
function yearOf(venue: Venue): string | undefined {
	return /20\d\d/.exec(presetFor(venue.name)?.name ?? venue.name)?.[0];
}

/** 이 페이지가 그 해의 것인가: 주소·제목·머리글에 연도가 있어야 한다 (지난해 페이지의 날짜를 막는다). */
function isEdition({ url, html }: Page, year: string | undefined): boolean {
	if (year === undefined) return true;
	const titles = [...html.matchAll(/<(title|h1|h2)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((match) => match[2]);
	return [url, ...titles].some((text) => text.includes(year) || new RegExp(`['’-]${year.slice(2)}\\b`).test(text));
}

const MAX_LINKS = 3;

/** 같은 사이트에서 날짜가 있을 만한 쪽들. */
function dateLinks({ url, html }: Page): string[] {
	const links = [...html.matchAll(/<a\b[^>]*href=["']([^"'#]+)[^>]*>([\s\S]*?)<\/a>/gi)].flatMap(([, href, inner]) => {
		const text = inner.replace(/<[^>]+>/g, " ").trim();
		if (!/\bdates\b|deadlines|call for (?:main conference )?papers|^\s*papers\s*$/i.test(text)) return [];
		const target = URL.parse(href.replace(/&amp;/g, "&"), url);
		return target !== null && target.host === new URL(url).host && target.href !== url ? [target.href] : [];
	});
	return [...new Set(links)].slice(0, MAX_LINKS);
}

/** 쪽마다 다르게 적힌 종류는 어느 것이 맞는지 모르므로 뺀다. */
function merge(first: PageDate[], second: PageDate[]): PageDate[] {
	const conflicts = first.filter((a) =>
		second.some((b) => a.kind === b.kind && a.kind !== "conference" && (a.date !== b.date || a.end !== b.end)),
	);
	return [
		...first.filter((date) => !conflicts.includes(date)),
		...second.filter((date) => !first.some((known) => known.kind === date.kind)),
	];
}

function isOver(venue: Venue, today: string): boolean {
	const last = venue.dates
		.map((date) => date.end ?? date.date)
		.sort()
		.at(-1);
	const year = yearOf(venue);
	return last !== undefined && last < today && (year === undefined || year < today.slice(0, 4));
}

/** 이 컴퓨터나 안쪽 네트워크로 가는 주소는 열지 않는다 (옮겨 간 주소도 매번 본다). */
function isPublicAddress(url: string): boolean {
	const parsed = URL.parse(url);
	if (parsed === null || !["http:", "https:"].includes(parsed.protocol)) return false;
	const host = parsed.hostname.replace(/^\[|\]$/g, "");
	return isIP(host) === 0 && host.includes(".") && !/\.(?:local|localhost|internal|lan|home|ts\.net)$/i.test(host);
}
