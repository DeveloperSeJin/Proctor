// 화면 보호기가 뜨기까지의 분. 화면 코드도 쓰므로 node:* 없이 따로 둔다.
export const SCREENSAVER_MINUTES = 5;
export const MAX_SCREENSAVER_MINUTES = 24 * 60;

/** 저장해도 되는 값인가. 0은 끔. */
export function isScreensaverMinutes(minutes: number): boolean {
	return Number.isInteger(minutes) && minutes >= 0 && minutes <= MAX_SCREENSAVER_MINUTES;
}
