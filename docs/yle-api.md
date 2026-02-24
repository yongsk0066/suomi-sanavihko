# YLE External API 조사 결과

> 조사일: 2026-02-18

## 인증

- **방식**: 모든 요청에 `app_id` + `app_key` 쿼리 파라미터
- **Rate limit**: 10 req/s, 300/hr, 7200/day (초과 시 401)
- **라이선스**: 비상업적 용도만 허용, Yle 브랜딩 표기 필요
- **앱 이름에 "Yle" 포함 불가**

## API 엔드포인트 현황

| API             | Base URL                           | 상태                 |
| --------------- | ---------------------------------- | -------------------- |
| Teletext API    | `external.api.yle.fi/v1/teletext/` | **동작함**           |
| Programs API v1 | `external.api.yle.fi/v1/programs/` | 2021년 폐기 (404)    |
| Programs API v3 | `programs.api.yle.fi/v3/`          | 별도 인증 필요 (403) |

**결론: Teletext API만 사용 가능**

## Teletext API

### 페이지 데이터 조회

```
GET https://external.api.yle.fi/v1/teletext/pages/{page}.json
    ?app_id=...&app_key=...
```

- `{page}`: 100~899 (모든 번호가 존재하지는 않음)
- 선택 파라미터: `content` (반환할 콘텐츠 유형 필터)

### 페이지 이미지 조회

```
GET https://external.api.yle.fi/v1/teletext/images/{page}/{subpage}.png
    ?app_id=...&app_key=...
```

- 720x456 PNG 이미지 반환

## 뉴스 페이지 디렉토리

| 페이지       | 내용                        | 용도             |
| ------------ | --------------------------- | ---------------- |
| **100**      | 헤드라인 (etusivu)          | 오늘의 주요 뉴스 |
| **101**      | 뉴스 목차                   | 페이지 번호 안내 |
| **102**      | 국내 뉴스 목차 (Kotimaa)    | 국내 기사 목록   |
| **103-108+** | 국내 뉴스 기사              | 개별 기사 본문   |
| **112**      | 긴급 알림 (Vaaratiedotteet) | 경보             |
| **130**      | 해외 뉴스 목차 (Ulkomaat)   | 해외 기사 목록   |
| **131-139+** | 해외 뉴스 기사              | 개별 기사 본문   |
| **160**      | 경제 목차 (Talous)          | 경제 기사 목록   |
| **161-162+** | 경제 기사                   | 개별 기사 본문   |
| **172**      | 금리/환율                   | 데이터           |
| **175**      | 주식시장                    | 데이터           |
| **190**      | 영어 뉴스 목차              | 비교 학습용      |
| **191-194**  | 영어 뉴스                   | 비교 학습용      |
| **201**      | 스포츠 뉴스                 |                  |
| **300-312**  | TV/라디오 편성표            |                  |
| **400-408**  | 날씨                        | 날씨 어휘        |
| **500-519**  | 지역 뉴스                   | 지역별 뉴스      |
| **700-799**  | 스웨덴어 콘텐츠             |                  |
| **800**      | 주간 매거진                 |                  |

### 학습에 유용한 페이지 우선순위

1. **102-108** (국내 뉴스) — 가장 일상적인 핀란드어
2. **130-139** (해외 뉴스) — 국제 어휘
3. **160-162** (경제) — 비즈니스 어휘
4. **400-408** (날씨) — 자연/날씨 어휘
5. **190-194** (영어 뉴스) — 핀란드어-영어 비교

## JSON 응답 구조

```
teletext
├── network: "YLE"
├── xml: "preserve"
└── page
    ├── number: "103"
    ├── name: "Kotimaa"          ← 섹션명 (기사 페이지는 빈 문자열)
    ├── subpagecount: "1"
    ├── prevpg / nextpg          ← 이전/다음 페이지 번호
    ├── toptype: "normal"|"group"|"block"
    ├── time: "2026-02-16T22:15:26"   ← 핀란드 현지 시간
    ├── utctime: "2026-02-16T20:15:26"
    └── subpage[]
        ├── number: "1"
        ├── time: "15"           ← 표시 시간(초)
        └── content[]
            ├── type: "text"     ← **순수 텍스트** (파싱에 사용)
            ├── type: "all"      ← 텔레텍스트 제어문자 포함
            └── type: "structured"  ← 캐릭터별 포맷팅 정보
```

### content type 별 차이

| type         | 설명                                   | 용도                     |
| ------------ | -------------------------------------- | ------------------------ |
| `text`       | 제어문자를 공백으로 치환한 순수 텍스트 | **단어 추출에 사용**     |
| `all`        | `{Yellow}`, `{DH}` 등 키워드 포함      | 포맷 정보 필요시         |
| `structured` | line > run 배열, bg/fg/size/link 속성  | 제목(double height) 구분 |

### structured 콘텐츠의 run 속성

```json
{
  "bg": "black",
  "fg": "yellow", // 색상: white, yellow, green, cyan 등
  "length": "12",
  "size": "double height", // 헤드라인
  "link": "500", // 다른 페이지 링크
  "Text": "Kotimaa"
}
```

- `size: "double height"` + `fg: "yellow"` → 기사 제목
- `fg: "white"` → 본문 텍스트
- `link` → 다른 텔레텍스트 페이지 참조

## 텍스트 파싱 전략

1. **type: "text"** 콘텐츠에서 line 배열의 Text 추출
2. 각 line은 40자 고정폭 (빈 줄은 Text 없음)
3. 줄바꿈 기준으로 문장 경계 판단
4. 앞뒤 공백 트림 후 합치면 기사 본문

### 예시 파싱 흐름

```
페이지 103 요청 → JSON 응답
→ teletext.page.subpage[0].content (type="text")
→ content.line[] 순회
→ line.Text 추출 (없으면 빈 줄)
→ 줄 합쳐서 기사 텍스트 완성
→ 토큰화 → 단어 추출
```

## 참고 링크

- 개발자 포털: https://developer.yle.fi/en/index.html
- API 문서: https://developer.yle.fi/en/api/index.html
- 텔레텍스트 이미지 튜토리얼: https://developer.yle.fi/tutorial-get-teletext-images/index.html
- Programs API v3 Swagger: https://docs.api.yle.fi/api/programs-api-v3/swagger.json
- 이용약관: http://developer.yle.fi/static/terms-of-service.pdf
- 문의: sitouttamistiimi@yle.fi (일반), api.apua@yle.fi (API 기술)
