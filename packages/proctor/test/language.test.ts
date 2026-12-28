// 영어 모드 시험: 화면에 보이는 한국어마다 영어가 있는가, 값이 드는 자리가 맞는가, 쓰지 않는 영어는 없는가.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { ENGLISH } from "../src/english.ts";
import { language, languageFrom, say, setLanguage, t } from "../src/language.ts";
import { VENUE_PRESETS } from "../src/vault/venue-presets.ts";
import { dateTitle, monthTitle, weekdayName, weekdayNames } from "../src/web/ui/dates.ts";
import { humanPrompt, replyHere, sentMark, withoutMark } from "../src/work/sessions.ts";

const SRC = join(import.meta.dirname, "../src");
const KOREAN = /[가-힣]/;

interface Text {
	/** 사전의 왼쪽 모양: 값이 드는 자리는 {0}, {1}… */
	text: string;
	/** t`…`로 감쌌는가 */
	tagged: boolean;
}

/** 소스의 문자열과 템플릿 (주석과 정규식은 뺀다). */
function textsIn(source: string): Text[] {
	const found: Text[] = [];
	let at = 0;
	const quoted = (quote: string): string => {
		const start = at++;
		while (source[at] !== quote) at += source[at] === "\\" ? 2 : 1;
		return source.slice(start, ++at);
	};
	const template = (): void => {
		const tagged = /(?:^|[^\w.])t$/.test(source.slice(Math.max(0, at - 2), at));
		let raw = "";
		let holes = 0;
		at++;
		while (source[at] !== "`") {
			if (source.startsWith("${", at)) {
				at += 2;
				code();
				at++;
				raw += `{${holes++}}`;
			} else {
				const size = source[at] === "\\" ? 2 : 1;
				raw += source.slice(at, at + size);
				at += size;
			}
		}
		at++;
		found.push({ text: unescaped(`\`${raw}\``), tagged });
	};
	/** 닫는 중괄호나 끝까지 */
	const code = (): void => {
		let depth = 0;
		while (at < source.length) {
			const char = source[at];
			if (source.startsWith("//", at)) at = source.indexOf("\n", at);
			else if (source.startsWith("/*", at)) at = source.indexOf("*/", at) + 2;
			else if (char === "/" && /(?:^|[(,=:[!&|?{};>]|\breturn)$/.test(source.slice(0, at).trimEnd().slice(-8))) {
				const regex = /^\/(?:\\.|\[(?:\\.|[^\]])*\]|[^/])+\//.exec(source.slice(at));
				at += regex === null ? 1 : regex[0].length;
			} else if (char === '"' || char === "'") found.push({ text: unescaped(quoted(char)), tagged: false });
			else if (char === "`") template();
			else {
				if (char === "{") depth++;
				if (char === "}" && depth-- === 0) return;
				at++;
			}
		}
	};
	code();
	return found.filter(({ text }) => KOREAN.test(text));
}

function unescaped(literal: string): string {
	const escapes: Record<string, string> = { n: "\n", t: "\t", r: "\r" };
	return literal.slice(1, -1).replace(/\\(.)/gs, (_match, char: string) => escapes[char] ?? char);
}

function read(file: string): Text[] {
	return textsIn(readFileSync(join(SRC, file), "utf8"));
}

const files = readdirSync(SRC, { recursive: true, encoding: "utf8" })
	.map((file) => file.replaceAll("\\", "/"))
	.filter((file) => file.endsWith(".ts") && !file.startsWith("evals/") && file !== "english.ts");

// 상수라 감싸지 않고 보일 때 say로 옮기는 글이 있는 서버 파일
const NAMED = [
	"irreversible.ts",
	"servers/rules.ts",
	"vault/venue-page.ts",
	"vault/venue-presets.ts",
	"work/agent-turn.ts",
];
// 두 언어에서 같게 보이거나, 영어를 바로 옆에 적은 글
const SAME = new Set(["한국어", "언어 · Language"]);
const ownDates = new Set(["{0}월 {1}일 {2}요일", "{0}년 {1}월"]);

describe("English mode", () => {
	after(() => setLanguage("ko"));

	it("has English for every Korean text on the screens", () => {
		const missing = files.flatMap((file) => {
			const isScreen = file.startsWith("web/ui/") || NAMED.includes(file);
			return read(file)
				.filter(({ text, tagged }) => (tagged || isScreen) && !SAME.has(text) && !ownDates.has(text))
				.filter(({ text }) => !Object.hasOwn(ENGLISH, text))
				.map(({ text }) => `${file}: ${text}`);
		});
		assert.deepEqual(missing, []);
	});

	it("wraps every Korean template on the screens, so it is looked up", () => {
		const bare = files
			.filter((file) => file.startsWith("web/ui/"))
			.flatMap((file) =>
				read(file).filter(({ text, tagged }) => !tagged && /\{\d\}/.test(text) && !ownDates.has(text)),
			);
		assert.deepEqual(bare, []);
	});

	it("uses the same values as the Korean, and no Korean", () => {
		const places = (text: string) => [...new Set(text.match(/(?<=\{)\d+/g))].sort();
		for (const [korean, english] of Object.entries(ENGLISH)) {
			assert.deepEqual(places(english), places(korean), korean);
			assert.doesNotMatch(english, KOREAN);
		}
	});

	it("has no English that nothing uses", () => {
		const used = new Set(files.flatMap((file) => read(file).map(({ text }) => text)));
		// 코드에 통째로 적지 않은 것: 요일 글자, 파일 이름에서 온 제목
		for (const name of [..."일월화수목금토", "작업 기록", "실험 기록"]) used.add(name);
		assert.deepEqual(
			Object.keys(ENGLISH).filter((text) => !used.has(text.replace(/\|\w+$/, ""))),
			[],
		);
	});

	it("changes texts, plurals and dates with the language", () => {
		setLanguage("ko");
		assert.equal(t`작업 폴더 ${1}개`, "작업 폴더 1개");
		assert.equal(dateTitle("2026-12-01"), "12월 1일 화요일");
		assert.equal(monthTitle("2026-12"), "2026년 12월");
		assert.equal(weekdayNames().join(""), "일월화수목금토");
		setLanguage("en");
		assert.equal(t`작업 폴더 ${1}개`, "1 work folder");
		assert.equal(t`작업 폴더 ${2}개`, "2 work folders");
		assert.equal(dateTitle("2026-12-01"), "Tuesday, December 1");
		assert.equal(monthTitle("2026-12"), "December 2026");
		assert.equal(weekdayName("2026-12-01"), "Tue");
		// 값에 든 {0}이나 연구원님이 적은 글은 건드리지 않는다
		assert.equal(t`찾지 못했습니다: ${"{0} toString"}`, "Search failed: {0} toString");
		assert.equal(say("내가 적은 날짜"), "내가 적은 날짜");
		assert.equal(say("toString"), "toString");
		assert.deepEqual([say("할 일"), say("할 일", "status"), say("검토", "status")], ["Tasks", "To do", "Review"]);
		assert.equal(languageFrom("fr"), "ko");
		assert.equal(language(), "en");
	});

	it("shows every known venue date in English", () => {
		setLanguage("en");
		for (const { name } of VENUE_PRESETS.flatMap((preset) => preset.dates)) assert.doesNotMatch(say(name), KOREAN);
	});

	it("still recognizes what was sent from the web in the other language", () => {
		for (const sentIn of ["ko", "en"] as const) {
			setLanguage(sentIn);
			const text = `${sentMark()}\nhow long?\n\n${replyHere()}`;
			setLanguage(sentIn === "ko" ? "en" : "ko");
			assert.equal(withoutMark(`${sentIn === "ko" ? "[Proctor에서 보냄]" : "[Sent from Proctor]"}\nhi`), "hi");
			const entry = {
				type: "attachment",
				attachment: { type: "queued_command", origin: { kind: "peer" }, prompt: text },
			};
			assert.equal(humanPrompt(entry), "how long?");
		}
	});
});
