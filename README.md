# VMA — Visual Merchandising Agent (공개 배포판)

브랜드 이름과 브랜드 사이트 주소를 넣으면 상품군 · 값어치 · 가치 축을 정리하고, 매장 집기 배치를 추천하는 웹사이트.
로컬판(`1130/flow_sim/site` + `app/server.py`, Ollama Gemma)을 그대로 옮기고, 언어 모델만 **Groq API**(무료 플랜, 모델 `openai/gpt-oss-120b`)로 바꿨다.

```
vma_web/
├─ app/
│  ├─ main.py        FastAPI 서버: 화면 서빙 + /vma/* API, 사용량 제한, 결과 캐시
│  ├─ vma_brand.py   자료 수집(위키백과 · 공식 사이트 · 네이버 쇼핑) + 상품군 · 값어치 · 가치 축
│  ├─ llm.py         Groq API 호출 (JSON 스키마로 답 받기)
│  └─ netsafe.py     사용자가 넣은 주소를 읽을 때 내부망 주소 차단
├─ static/           사이트 화면 (index.html · app.js · viz3d.js · cad.js · samples · layouts)
├─ requirements.txt
├─ Dockerfile
└─ render.yaml
```

## 로컬에서 실행

```powershell
pip install -r requirements.txt
$env:GROQ_API_KEY = "gsk_..."     # console.groq.com 에서 무료로 발급한 키
python -m uvicorn main:app --app-dir app --port 8000
```
→ http://localhost:8000

## Render에 배포

1. 이 `vma_web` 폴더를 GitHub 저장소로 올린다 (키는 절대 커밋하지 않는다).
2. Render → **New → Blueprint** → 저장소 선택 → `render.yaml`을 읽어 서비스가 만들어진다.
3. 서비스의 **Environment**에 `GROQ_API_KEY` 값을 넣는다.
4. 배포가 끝나면 `https://vma-xxxx.onrender.com` 주소로 접속. `/healthz`에서 `"key": true` 확인.

무료 플랜은 15분 동안 접속이 없으면 잠들고, 첫 접속 때 깨어나는 데 수십 초 걸린다.

## 환경 변수

| 이름 | 기본값 | 설명 |
|---|---|---|
| `GROQ_API_KEY` | (필수) | Groq API 키 (무료 플랜) |
| `VMA_MODEL` | `openai/gpt-oss-120b` | 쓸 모델 (strict 구조화 출력 지원 모델이어야 함) |
| `EVIDENCE_CHARS` | 6000 | 모델에 넘기는 자료 글자 수 상한 (무료 플랜 분당 토큰 한도 때문) |
| `RATE_PER_HOUR` | 30 | 접속 IP 하나가 한 시간에 보낼 수 있는 AI 요청 수 (브랜드 하나 분석에 2~3회) |
| `IMG_PER_HOUR` | 40 | 상품 사진 찾기 요청 수 |
| `DAILY_AI_LIMIT` | 300 | 서버 전체 하루 AI 요청 상한 — 요금 보호 |
| `CACHE_TTL` | 86400 | 같은 입력의 결과를 다시 쓰는 시간(초) |
| `NAVER_CLIENT_ID` / `NAVER_CLIENT_SECRET` | 없음 | 네이버 쇼핑 검색 (있으면 상품명 · 가격 자료가 늘어난다) |

## 로컬판과 달라진 점

- Ollama(Gemma) → Groq API (`llm.py`). 같은 JSON 스키마를 strict 모드로 넘긴다 (모든 칸 required, 숫자 범위는 받은 뒤 코드에서 맞춘다).
- 무료 플랜 한도는 이 사이트 전체(Groq 계정 하나)가 나눠 쓴다. 넘으면 요금이 아니라 429 → "잠시 뒤 다시" 안내. 같은 입력은 24시간 캐시해서 한도를 아낀다.
- 사용자가 넣은 사이트 주소는 http/https · 80/443 포트 · 공인 IP만 읽는다. 리다이렉트도 매번 검사.
- 빠진 기능: JuPedSim 정밀 계산(`/vma/jps`), 개발용 저장(`/vma/devsave`), 패널 앱 프록시(`/api/*`).
- 레이아웃 사례 경로: `../layouts/` → `layouts/` (static 안으로 옮김).
