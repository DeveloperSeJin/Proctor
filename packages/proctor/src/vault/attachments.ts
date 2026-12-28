// 연구노트에 붙인 이미지: <프로젝트>/attachments/<날짜 시각>.png, 노트에는 ![[파일.png]] (docs/record.md 2장).
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { projectDir } from "./paths.ts";
import { createFile } from "./tracked-write.ts";

// SVG는 스크립트를 담을 수 있어 받지 않는다
const EXTENSION_BY_TYPE: Record<string, string> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/gif": "gif",
	"image/webp": "webp",
};

const TYPE_BY_EXTENSION: Record<string, string> = {
	...Object.fromEntries(Object.entries(EXTENSION_BY_TYPE).map(([type, extension]) => [extension, type])),
	jpeg: "image/jpeg",
};

const ATTACHMENTS_DIR = "attachments";

/** 이미지를 저장하고 파일 이름을 돌려준다. 받지 않는 종류면 undefined. now는 이름에 쓰는 이 컴퓨터 시각. */
export async function saveImage(
	vaultRoot: string,
	project: string,
	image: { type: string; bytes: Uint8Array },
	now: Date,
	ledgerPath: string,
): Promise<string | undefined> {
	const extension = EXTENSION_BY_TYPE[image.type];
	if (extension === undefined) return undefined;
	const pad = (value: number) => String(value).padStart(2, "0");
	const base = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
	for (let copy = 1; copy < 100; copy++) {
		const file = `${copy === 1 ? base : `${base} (${copy})`}.${extension}`;
		const path = join(projectDir(vaultRoot, project), ATTACHMENTS_DIR, file);
		if ((await createFile(path, image.bytes, ledgerPath)).kind === "ok") return file;
	}
	throw new Error(`Too many images named ${base}`);
}

/** 붙인 이미지를 읽는다. 폴더 밖을 가리키거나 이미지가 아니거나 없으면 undefined. */
export async function readImage(
	vaultRoot: string,
	project: string,
	file: string,
): Promise<{ type: string; bytes: Uint8Array } | undefined> {
	const extension = /^[^/\\:]+\.([A-Za-z]+)$/.exec(file)?.[1].toLowerCase() ?? "";
	const type = Object.hasOwn(TYPE_BY_EXTENSION, extension) ? TYPE_BY_EXTENSION[extension] : undefined;
	if (type === undefined || file.startsWith(".")) return undefined;
	try {
		return { type, bytes: await readFile(join(projectDir(vaultRoot, project), ATTACHMENTS_DIR, file)) };
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
}
