// 새 연구 프로젝트 만들기: 10_Projects/<이름>/_project.md 하나. 할 일·연구노트 파일은 처음 쓸 때 생긴다.
// 볼트에 연구원님의 틀(90_Templates/Project.md)이 있으면 그 틀로 만든다.
import { join } from "node:path";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";
import { PROJECT_FILE, PROJECT_TEMPLATE, projectDir } from "./paths.ts";
import { addCodeFolder, projectFromFrontmatter, readOptional } from "./project.ts";
import { createFile, type WriteResult } from "./tracked-write.ts";

/** 만들 프로젝트. */
export interface NewProject {
	/** 폴더 이름이자 화면의 이름 */
	name: string;
	/** 작업 폴더들 (_project.md에 적을 모양: ~/x, D:/x, 서버:~/x) */
	code: string[];
	/** owner/name */
	github: string | undefined;
}

const DEFAULT_TEMPLATE =
	"---\nname: {{title}}\nstatus: active\ntags: []\nstarted: {{date}}\n---\n# {{title}}\n\n## 목표\n";

const MAX_NAME = 80;

/** 폴더 이름으로 쓸 수 있는가: Windows와 Obsidian 링크가 받는 글자만. 점·밑줄로 시작하면 목록에 보이지 않는다. */
export function isNewProjectName(name: string): boolean {
	return name.length <= MAX_NAME && /^[^\s._][^\\/:*?"<>|#^[\]\p{Cc}]*$/u.test(name) && !/[\s.]$/.test(name);
}

/** 프로젝트를 만든다. _project.md가 이미 있으면 건드리지 않고 exists. */
export async function createProject(
	vaultRoot: string,
	project: NewProject,
	today: string,
	ledgerPath: string,
): Promise<WriteResult> {
	const template = await readOptional(join(vaultRoot, PROJECT_TEMPLATE));
	const text =
		(template === undefined ? undefined : fillTemplate(template, project, today)) ??
		fillTemplate(DEFAULT_TEMPLATE, project, today);
	if (text === undefined) throw new Error(`Cannot write the frontmatter for ${project.name}`);
	return createFile(join(projectDir(vaultRoot, project.name), PROJECT_FILE), text, ledgerPath);
}

/** 틀의 {{title}}·{{date}}를 채우고 작업 폴더와 저장소를 적는다. 다시 읽어 그대로 나오지 않으면 (틀이 깨짐 등) undefined. */
export function fillTemplate(template: string, project: NewProject, today: string): string | undefined {
	const parts = /^(---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))([\s\S]*)$/.exec(template);
	if (parts === null) return undefined;
	const [, open, frontmatter, close, body] = parts;
	const fill = (text: string, title: string) =>
		text.replaceAll("{{title}}", () => title).replaceAll("{{date}}", () => today);
	// 앞머리는 YAML이라 이름을 따옴표로 감싼다 ("2027"이나 "- x"도 글로 읽히게)
	let head = fill(frontmatter, JSON.stringify(project.name));
	if (project.github !== undefined) {
		const line = `github: ${project.github}`;
		head = /^github:.*$/m.test(head) ? head.replace(/^github:.*$/m, () => line) : `${head}\n${line}`;
	}
	let text: string | undefined = open + head + close + fill(body, project.name);
	for (const folder of project.code) text = text === undefined ? undefined : addCodeFolder(text, folder);
	return text !== undefined && readsBack(text, project) ? text : undefined;
}

function readsBack(text: string, project: NewProject): boolean {
	try {
		const { title, code, github } = projectFromFrontmatter("", parseFrontmatter(text).frontmatter);
		const wanted = [project.name, project.code, project.github === undefined ? github : [project.github]];
		return JSON.stringify([title, code, github]) === JSON.stringify(wanted);
	} catch {
		return false;
	}
}
