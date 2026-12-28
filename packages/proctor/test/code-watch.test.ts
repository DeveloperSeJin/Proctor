// 코드가 바뀐 것을 알아채는지, 고장 난 코드로 바꿔 켜지 않는지.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { checkCode, watchCode } from "../src/web/code-watch.ts";

it("tells screen changes from server changes, and checks that new code starts", async () => {
	const root = await mkdtemp(join(tmpdir(), "proctor-code-"));
	try {
		await mkdir(join(root, "web", "ui"), { recursive: true });
		await writeFile(join(root, "web", "ui", "app.ts"), "1");
		await writeFile(join(root, "web", "server.ts"), "1");
		const seen: string[] = [];
		const stop = watchCode(
			root,
			async (where) => {
				seen.push(where);
			},
			20,
		);
		const until = async (count: number) => {
			for (let tries = 0; seen.length < count && tries < 300; tries++)
				await new Promise((done) => setTimeout(done, 10));
		};
		await new Promise((done) => setTimeout(done, 300));
		assert.deepEqual(seen, []);
		await writeFile(join(root, "web", "ui", "app.ts"), "22");
		await until(1);
		await writeFile(join(root, "web", "server.ts"), "process.exit(0); // 22");
		await until(2);
		stop();
		assert.deepEqual(seen, ["ui", "server"]);
		assert.equal(await checkCode(join(root, "web", "server.ts")), undefined);
		await writeFile(join(root, "web", "server.ts"), "const = 3");
		assert.match((await checkCode(join(root, "web", "server.ts"))) ?? "", /SyntaxError/);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
