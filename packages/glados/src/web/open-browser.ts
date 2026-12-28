// 기본 브라우저로 화면을 연다. 열지 못하면 터미널에 나온 주소를 연구원님이 연다.
import { spawn } from "node:child_process";

const OPENERS: Partial<Record<NodeJS.Platform, [string, ...string[]]>> = {
	win32: ["rundll32.exe", "url.dll,FileProtocolHandler"],
	darwin: ["open"],
	linux: ["xdg-open"],
};

/** 주소를 기본 브라우저로 연다. */
export function openBrowser(address: string): void {
	const opener = OPENERS[process.platform];
	if (opener === undefined) return;
	const [command, ...args] = opener;
	const child = spawn(command, [...args, address], { stdio: "ignore", detached: true });
	child.on("error", () => {});
	child.unref();
}
