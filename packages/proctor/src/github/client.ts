import { t } from "../language.ts";
// GitHub REST API를 읽기만 한다 (GET만, api.github.com에만). 켜는 법은 환경 변수 PROCTOR_GITHUB_TOKEN 하나이고, 기본은 꺼짐.
// 토큰은 파일·화면·오류 글에 남기지 않는다.

/** 요청 하나를 보낸다. (시험에서 바꿔 끼운다) */
export type Fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<Response>;

/** GitHub가 거절했거나 닿지 않음. 글은 연구원님이 고칠 것을 적는다. */
export class GitHubError extends Error {}

const API = "https://api.github.com";
// GitHub 토큰의 머리. 다른 비밀을 잘못 넣었으면 GitHub로 보내지 않는다 (12-27에 실제로 있었다)
const TOKEN = /^(?:github_pat_|gh[a-z]_)/;
const TIMEOUT_MS = 20_000;

/** 읽기 전용 연결. sent로 밖에 보낸 횟수를 센다 (docs/record.md 9번). */
export class GitHubClient {
	/** 켠 뒤 보낸 요청 수 */
	sent = 0;
	private readonly token: string | undefined;
	private readonly fetch: Fetch;

	/** token이 없으면 공개 저장소만 읽힌다. */
	constructor(token: string | undefined, fetcher: Fetch = fetch) {
		this.token = token;
		this.fetch = fetcher;
	}

	/** path는 "/repos/…"처럼 코드가 만든 것만. */
	async get(path: string): Promise<unknown> {
		if (this.token !== undefined && !TOKEN.test(this.token))
			throw new GitHubError(
				t`PROCTOR_GITHUB_TOKEN이 GitHub 토큰이 아니라 보내지 않았습니다. github_pat_로 시작하는 값을 넣어 주세요`,
			);
		this.sent++;
		let response: Response;
		try {
			response = await this.fetch(`${API}${path}`, {
				headers: {
					accept: "application/vnd.github+json",
					"x-github-api-version": "2022-11-28",
					"user-agent": "proctor",
					...(this.token === undefined ? {} : { authorization: `Bearer ${this.token}` }),
				},
				signal: AbortSignal.timeout(TIMEOUT_MS),
			});
		} catch {
			throw new GitHubError(t`연결되지 않습니다. 인터넷을 확인해 주세요`);
		}
		if (!response.ok) throw new GitHubError(explain(response));
		return response.json();
	}
}

function explain(response: Response): string {
	if (response.status === 401) return t`토큰이 틀렸거나 기한이 지났습니다. PROCTOR_GITHUB_TOKEN을 확인해 주세요`;
	if (response.headers.get("x-ratelimit-remaining") === "0" || response.status === 429)
		return t`GitHub의 시간당 요청 수를 다 썼습니다. 한 시간 안에 풀립니다`;
	if (response.status === 403) {
		// GitHub가 이 요청에 필요한 권한을 알려 준다 ("contents=read")
		const needed = response.headers.get("x-accepted-github-permissions") ?? "contents=read, pull_requests=read";
		return t`토큰에 권한이 없습니다 (필요: ${needed}). GitHub의 토큰 설정에서 켜 주세요`;
	}
	if (response.status === 404) return t`저장소가 보이지 않습니다. 이름과, 토큰에 이 저장소를 넣었는지 확인해 주세요`;
	return t`GitHub 오류 ${response.status}`;
}

/** PROCTOR_GITHUB_TOKEN이 있으면 연결, 없으면 undefined (꺼짐). */
export function githubFromEnv(env: NodeJS.ProcessEnv): GitHubClient | undefined {
	const token = env.PROCTOR_GITHUB_TOKEN?.trim();
	return token ? new GitHubClient(token) : undefined;
}
