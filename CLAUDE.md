# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 프로젝트 개요

핀란드어 소스(YLE Teletext, Selkouutiset)에서 기사를 수집하고, 단어를 추출/등록하면 AI enrichment → Voikko dedup → DB 저장 → vocabulary 파일 생성까지 자동 파이프라인으로 처리하는 CLI 도구.

## 기술 스택

- **Runtime**: Bun (bun:sqlite 빌트인), 빌드 없이 TS 직접 실행
- **DB**: SQLite (bun:sqlite), WAL 모드, Drizzle ORM (sync 모드)
- **CLI**: Commander.js
- **AI**: Anthropic SDK — enrichment용 (claude-sonnet-4-6, 50단어 배치 × 4 병렬)
- **Dedup**: `@yongsk0066/voikko` (WASM 기반 핀란드어 형태소 분석)
- **Test**: Vitest

## 실행

```bash
bun run src/index.ts <cmd>   # 직접 실행 (빌드 불필요)
bun run dev -- <cmd>         # 동일 (package.json script)
bun vitest run               # 테스트
```

CLI 명령: `fetch`, `selko`, `list`, `read`, `add`, `words`, `lookup`, `export`, `audit`, `serve`
각 명령의 옵션은 `--help`로 확인.

## 환경변수 (.env)

```
YLE_APP_ID=...          # YLE Teletext API
YLE_APP_KEY=...
ANTHROPIC_API_KEY=...   # AI enrichment용
```

Bun이 .env를 자동 로드.

## 아키텍처

```
src/
├── index.ts              # CLI 진입점 — 선언적 명령 등록만
├── config.ts             # 경로 + 환경 설정
├── types.ts              # 공유 도메인 타입 (RawWord, WordInput, CollectedArticle)
│
├── commands/             # 명령 핸들러 (관심사별 그룹)
│   ├── collect.ts        #   기사 수집 (모든 소스 공통)
│   ├── add.ts            #   단어 임포트 파이프라인
│   ├── query.ts          #   list, read, words, lookup (조회)
│   └── manage.ts         #   export, audit, serve (관리)
│
├── sources/              # 외부 데이터 소스 (확장 가능)
│   ├── types.ts          #   ArticleSource 인터페이스
│   ├── index.ts          #   소스 레지스트리
│   ├── teletext.ts       #   YLE Teletext (API + 파서)
│   └── selko.ts          #   Selkouutiset (HTML 스크래핑)
│
├── pipeline/             # 데이터 변환 단계
│   ├── parse.ts          #   입력 파일 파싱 (CSV/JSON)
│   ├── enrich.ts         #   AI enrichment (Anthropic)
│   └── dedup.ts          #   Voikko 3단계 중복 체크
│
└── store/                # 영속성 레이어
    ├── schema.ts         #   Drizzle 테이블 스키마
    ├── db.ts             #   DB 초기화 + 쿼리 함수
    └── export.ts         #   vocabulary.json 내보내기
```

### 데이터 파이프라인 (`add <file>`)

```
입력 (CSV/JSON)
  → pipeline/parse.ts    # RawWord[] 파싱 (헤더 자동 감지, 컬럼 alias 매핑)
  → pipeline/enrich.ts   # AI: 빈 필드(en, ko, ko_pron, pos, example) 채움
  → commands/add.ts      # 메타데이터 부착 → WordInput[]
  → pipeline/dedup.ts    # Voikko 3단계: exact → lemma → levenshtein(≤2)
  → store/db.ts          # UPSERT (frequency++, 빈 필드만 새 값으로 merge)
  → store/export.ts      # web/vocabulary.json 전체 덤프
```

### 소스 확장 방법

새로운 기사 소스를 추가하려면:

1. `src/sources/`에 새 파일 생성 (예: `yle-news.ts`)
2. `ArticleSource` 인터페이스 구현 (`name` + `collect()` AsyncGenerator)
3. `src/sources/index.ts` 레지스트리에 등록
4. 필요 시 `src/index.ts`에 CLI 명령 추가

## 개발 컨벤션

- DB가 **Single Source of Truth** — `web/vocabulary.json`은 파생물이지만 GitHub Pages 배포용으로 커밋에 포함
- **타입 경계**: `RawWord` (파싱 후) → `enrich()` → `WordInput` (DB 저장용). 변환은 `commands/add.ts`의 `attachMetadata`에서 명시적으로 수행
- Drizzle 쿼리는 `.all()`, `.get()`, `.run()` 명시적 호출 (sync 모드)
- `importWords()`는 UPSERT의 `excluded.*` 참조 때문에 raw SQL prepared statement 사용
- import 경로는 `.js` 확장자 포함 (ESM, Bun이 TS→JS 자동 해석)
- YLE API throttle: 120ms 간격, Selkouutiset: 500ms 간격
- `index.ts`는 선언적 명령 등록만 — 로직은 `commands/`에 위임
