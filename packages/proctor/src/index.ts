// Proctor 확장의 시작점: 권한 확인, 프롬프트, 볼트 도구(오늘·검색·정리·작업 모으기), 실험 명령을 Pi에 붙인다.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerExperimentCommands } from "./experiment/command.ts";
import { continueOldVariables } from "./old-names.ts";
import { registerPermissionGate } from "./permissions.ts";
import { registerPersona } from "./persona.ts";
import { registerLookupLimit } from "./search/limit.ts";
import { registerSearchTool } from "./search/tool.ts";
import { defaultSettingsPath, savedEnv } from "./settings-file.ts";
import { registerOrganizeTools } from "./vault/organize-tools.ts";
import { registerShowTool } from "./vault/show-tool.ts";
import { registerVaultTool } from "./vault/tool.ts";
import { registerAgentsTool, registerWorkTool } from "./work/tool.ts";

/** Pi가 Proctor 확장을 불러올 때 한 번 부른다. */
export default function proctor(pi: ExtensionAPI): void {
	continueOldVariables(process.env);
	Object.assign(process.env, savedEnv(defaultSettingsPath()));
	registerPermissionGate(pi);
	registerPersona(pi);
	registerVaultTool(pi);
	registerSearchTool(pi);
	registerOrganizeTools(pi);
	registerShowTool(pi);
	registerLookupLimit(pi);
	registerWorkTool(pi);
	registerAgentsTool(pi);
	registerExperimentCommands(pi);
}
