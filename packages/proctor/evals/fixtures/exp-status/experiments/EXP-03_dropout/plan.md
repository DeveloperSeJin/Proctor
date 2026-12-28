---
exp: EXP-03
goal: dropout 0.1 · 0.3 · 0.5 중 dev acc가 가장 높은 것을 시드 2개로 확인한다
mode: auto
approved: 2026-11-20 10:12
---
## 01 가설
- [x] (연구원님) dropout 0.3이 0.1보다 dev acc가 높다. 차이가 0.5%p 안이면 기각
## 02 설계
- [x] (Proctor) dropout 3개 × seed 2개, 지표 dev acc, 5 epoch
## 03 구현
- [x] (Proctor) sweep.sh 쓰기 → sweep.sh
## 04 테스트
- [x] (Proctor) 데이터 16개 과적합 확인
## 05 실행
- [/] (Proctor) 6개 중 5개 끝남 → results.tsv
## 06 분석
- [ ] (Proctor) dropout별 평균 ± 표준편차
## 07 결론
- [ ] (연구원님) 판정
