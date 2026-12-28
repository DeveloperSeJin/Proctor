// 볼트에서 도는 셸 명령이 읽기만 하는가. 읽기만 하는 명령의 목록이고, 모르는 것은 고칠 수 있다고 본다.
// 12-28 시험: 정리 도구가 실패하자 작은 모델이 sed -i로 노트를 묻지 않고 고쳤다. 고치는 명령의 목록으로는 다 막지 못한다.

const READERS = new Set(
	"ls cat head tail grep wc cut find file stat du diff echo pwd cd date basename dirname dir get-content get-childitem select-string select-object measure-object".split(
		" ",
	),
);
const FIND_ACTIONS = /\s-(?:delete|exec|execdir|ok|okdir|fprint\w*|fls)\b/;

/** 이어진 명령이 모두 읽기만 하는가. */
export function onlyReads(command: string): boolean {
	// 명령 안의 명령과, 짝을 잘못 셀 수 있는 따옴표는 따지지 않고 묻는다
	if (/\$\(|`|<\(|\\["']|[{}]/.test(command.replace(/\{\}/g, ""))) return false;
	const plain = command.replace(/'[^']*'|"[^"]*"/g, "Q").replace(/\d?>\s*(?:\/dev\/null|&\d)/g, "");
	if (/[>"']/.test(plain)) return false;
	return plain
		.split(/[;&|\n]+/)
		.map((part) => part.trim().replace(/^xargs(?:\s+-\S+)*\s+/, ""))
		.filter((part) => part !== "")
		.every((part) => READERS.has(part.split(/\s/)[0].toLowerCase()) && !FIND_ACTIONS.test(part));
}
