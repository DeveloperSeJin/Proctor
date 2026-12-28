// 학회 화면에서 골라 넣는 유명한 학회·저널. 날짜는 CHECKED 날에 공식 페이지에서 사람이 읽을 수 있게 적힌 것만 옮겼다
// (모델이 지어낸 날짜를 막으려고, docs/lessons.md). 공식 페이지에 아직 없는 날짜는 비워 둔다. 그 뒤에 바뀐 날짜는
// 공식 사이트 확인(../web/venue-checks.ts)이 학회 파일에 반영한다. 해가 바뀌면 여기를 새로 고친다.
// 브라우저도 쓰므로 node:*를 부르지 않는다.
import type { Venue, VenueDate } from "./venues.ts";

/** 아래 날짜를 공식 페이지에서 확인한 날. */
const CHECKED = "2026-12-28";

export interface VenuePreset extends Venue {
	field: "AI" | "NLP" | "HCI" | "저널";
	url: string;
	/** 날짜가 적힌 쪽이 따로 있으면. 아직 열리지 않은 쪽이어도 된다 (열리면 날짜가 들어온다) */
	datesUrl?: string;
	checked: string | undefined;
}

export const VENUE_PRESETS: VenuePreset[] = [
	conference("AI", "ICML2027", "https://icml.cc/Conferences/2027/Dates", [
		aoe("초록 마감", "2027-01-14"),
		aoe("논문 마감", "2027-01-22"),
		day("결과 발표", "2027-05-03"),
		day("학회 기간", "2027-07-31", "2027-08-06"),
	]),
	conference("AI", "IJCAI2027", "https://2027.ijcai.org/", [
		aoe("초록 마감", "2027-01-04"),
		aoe("논문 마감", "2027-01-11"),
		day("결과 발표", "2027-04-21"),
		day("학회 기간", "2027-08-07", "2027-08-13"),
	]),
	conference("AI", "ICLR2027", "https://iclr.cc/Conferences/2027/Dates", [
		aoe("논문 마감", "2026-09-25"),
		day("학회 기간", "2027-04-26", "2027-04-30"),
	]),
	conference("AI", "AAAI2027", "https://aaai.org/conference/aaai/aaai-27/", [
		aoe("논문 마감", "2026-07-28"),
		day("학회 기간", "2027-02-16", "2027-02-23"),
	]),
	conference("AI", "CVPR2027", "https://cvpr.thecvf.com/Conferences/2027/Dates", [
		aoe("논문 마감", "2026-11-16"),
		aoe("결과 발표", "2027-02-25"),
		day("학회 기간", "2027-06-20", "2027-06-24"),
	]),
	{
		...conference("AI", "NeurIPS2027", "https://neurips.cc/", []),
		datesUrl: "https://neurips.cc/Conferences/2027/Dates",
	},
	conference("NLP", "ACL2027", "https://2027.aclweb.org/", [
		aoe("논문 마감 (ARR)", "2027-01-04"),
		day("저자 답변", "2027-02-14", "2027-02-18"),
		aoe("Commitment 마감", "2027-03-15"),
		day("결과 발표", "2027-05-07"),
		aoe("Camera-ready 마감", "2027-05-21"),
		day("학회 기간", "2027-08-17", "2027-08-22"),
	]),
	conference("NLP", "EMNLP2027", "https://2027.emnlp.org/", [
		aoe("논문 마감 (ARR)", "2027-04-05"),
		day("학회 기간", "2027-11-02", "2027-11-07"),
	]),
	conference("NLP", "NAACL2027", "https://2027.naacl.org/", [
		aoe("논문 마감 (ARR)", "2026-10-12"),
		day("결과 발표", "2027-02-10"),
		aoe("Camera-ready 마감", "2027-03-03"),
		day("학회 기간", "2027-06-01", "2027-06-05"),
	]),
	conference("NLP", "EACL2027", "https://2027.eacl.org/", [
		aoe("논문 마감 (ARR)", "2026-08-03"),
		day("학회 기간", "2027-03-09", "2027-03-14"),
	]),
	conference("HCI", "CHI2027", "https://chi2027.acm.org/", [
		aoe("논문 마감", "2026-09-10"),
		aoe("포스터·데모 마감", "2027-01-21"),
		day("학회 기간", "2027-05-10", "2027-05-14"),
	]),
	conference("HCI", "UIST2027", "https://uist.acm.org/2027/", [
		day("초록 마감", "2027-03-31", undefined, "17:00 Vienna"),
		day("논문 마감", "2027-04-07", undefined, "17:00 Vienna"),
		day("학회 기간", "2027-10-26", "2027-10-29"),
	]),
	conference("HCI", "ACII2027", "https://acii-conf.net/2027/", [
		aoe("초록 마감", "2027-03-01"),
		aoe("논문 마감", "2027-03-07"),
		day("학회 기간", "2027-09-01", "2027-09-04"),
	]),
	conference("HCI", "CSCW2027", "https://cscw.acm.org/2027/", [
		day("학회 기간", "2027-10-16", "2027-10-20", "논문은 상시 접수"),
	]),
	conference("HCI", "UbiComp2027", "https://www.ubicomp.org/ubicomp-iswc-2027/", [
		day("학회 기간", "2027-10-03", "2027-10-07"),
	]),
	conference("HCI", "IUI2027", "https://iui.acm.org/2027/", [
		day("논문 마감", "2026-08-20"),
		day("학회 기간", "2027-02-08", "2027-02-11"),
	]),
	journal("TNSRE", "https://www.embs.org/tnsre/"),
	journal("JBHI", "https://www.embs.org/jbhi/"),
	journal("TAFFC", "https://www.computer.org/csdl/journal/ta"),
	journal("JNE", "https://iopscience.iop.org/journal/1741-2552"),
];

/** 파일 이름에 맞는 목록의 학회. 연도 없이("ACL") 넣었거나 띄어 쓴("ACL 2027") 것도 같은 학회로 본다. */
export function presetFor(venue: string): VenuePreset | undefined {
	const name = venue.replace(/\s+/g, "");
	return VENUE_PRESETS.find((preset) => preset.name === name || preset.name.replace(/\d+$/, "") === name);
}

/** 이 학회 파일에 아직 없는, 지나지 않은 공식 날짜. 연구원님이 다른 이름으로 적은 같은 날은 있는 것으로 본다. */
export function missingDates(venue: Pick<Venue, "name" | "dates">, today: string): VenueDate[] {
	return (presetFor(venue.name)?.dates ?? []).filter(
		({ date, end }) =>
			(end ?? date) >= today && !venue.dates.some((known) => known.date === date && known.end === end),
	);
}

function conference(field: VenuePreset["field"], name: string, url: string, dates: VenueDate[]): VenuePreset {
	return { field, name, kind: "conference", url, checked: dates.length === 0 ? undefined : CHECKED, dates };
}

function journal(name: string, url: string): VenuePreset {
	return { field: "저널", name, kind: "journal", url, checked: undefined, dates: [] };
}

function day(name: string, date: string, end?: string, note?: string): VenueDate {
	return { name, date, end, note };
}

/** 마감 시각이 Anywhere on Earth인 날짜. */
function aoe(name: string, date: string): VenueDate {
	return day(name, date, undefined, "AoE");
}
