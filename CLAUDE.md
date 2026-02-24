# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 프로젝트 개요

핀란드어 소스(YLE Teletext, Selkouutiset)에서 기사를 수집하고, 단어를 추출/등록하면 AI enrichment → Voikko dedup → DB 저장 → vocabulary 파일 생성까지 자동 파이프라인으로 처리하는 CLI 도구.

## 기술 스택

- **Runtime**: Bun (bun:sqlite 빌트인), 빌드 없이 TS 직접 실행
- **DB**: SQLite (bun:sqlite), WAL 모드, Drizzle ORM (sync 모드)
- **CLI**: Commander.js
- **AI**: Anthropic SDK — enrichment용 (claude-sonnet-4, 50단어 배치 × 4 병렬)
- **Dedup**: Python (libvoikko) — `scripts/dedup.py`, TS에서 subprocess로 호출

## 실행

```bash
bun run src/index.ts <cmd>   # 직접 실행 (빌드 불필요)
bun run dev -- <cmd>         # 동일 (package.json script)
```

CLI 명령: `fetch`, `selko`, `list`, `read`, `add`, `words`, `save`, `export`, `audit`, `serve`
각 명령의 옵션은 `--help`로 확인.

## 환경변수 (.env)

```
YLE_APP_ID=...          # YLE Teletext API
YLE_APP_KEY=...
ANTHROPIC_API_KEY=...   # AI enrichment용
```

Bun이 .env를 자동 로드.

## 아키텍처: 데이터 파이프라인

`add <file>` 명령이 전체 파이프라인을 오케스트레이션:

```
입력 (CSV/JSON)
  → pipeline/parse.ts    # 파싱 (헤더 자동 감지, 컬럼 alias 매핑)
  → pipeline/enrich.ts   # AI: 빈 필드(en, ko, ko_pron, pos, example) 채움
  → pipeline/dedup.ts    # Voikko 3단계: exact → lemma → levenshtein(≤2)
  → store/db.ts          # UPSERT (frequency++, 빈 필드만 새 값으로 merge)
  → store/export.ts      # web/vocabulary.json 전체 덤프
```

- **sources/**: 외부 데이터 수집 (`api.ts` = YLE Teletext, `selko.ts` = Selkouutiset HTML 스크래핑)
- **pipeline/**: 처리 단계 (parse → enrich → dedup)
- **store/**: DB 스키마(`schema.ts`), 쿼리(`db.ts`), export(`export.ts`)
- **web/**: 단어장 뷰어 (index.html + vocabulary.json, `serve` 명령으로 로컬 서버)

## 개발 컨벤션

- DB가 **Single Source of Truth** — `web/vocabulary.json`은 파생물이지만 GitHub Pages 배포용으로 커밋에 포함
- Drizzle 쿼리는 `.all()`, `.get()`, `.run()` 명시적 호출 (sync 모드)
- `importWords()`는 UPSERT의 `excluded.*` 참조 때문에 raw SQL prepared statement 사용
- `WordInput` 인터페이스는 `ko_pron` (snake_case) 유지 — DB 경계에서 `koPron`으로 매핑
- import 경로는 `.js` 확장자 포함 (ESM, Bun이 TS→JS 자동 해석)
- `config.ts`에서 `import.meta.dir` 기반으로 PROJECT_ROOT 결정
- Voikko dedup은 Python subprocess (`uv run scripts/dedup.py`) — macOS에서 `DYLD_LIBRARY_PATH=/opt/homebrew/lib` 필요, 사용 불가 시 exact-match fallback
- YLE API throttle: 120ms 간격, Selkouutiset: 500ms 간격
