"""VMA 공개 웹 서버 (FastAPI).

- static/  : 사이트 화면 (index.html · app.js · Three.js 등)을 그대로 서빙
- /vma/*   : 브랜드 자료 수집 + Groq API(무료 플랜)로 상품군 · 값어치 · 가치 축 · 상품 사진

실행 (로컬):  uvicorn main:app --app-dir app --port 8000
환경 변수:
  GROQ_API_KEY       (필수) console.groq.com 에서 받은 API 키 (무료 플랜)
  VMA_MODEL          (선택) 기본 openai/gpt-oss-120b
  RATE_PER_HOUR      (선택) IP 하나가 한 시간에 쓸 수 있는 AI 요청 수, 기본 30 (브랜드 하나 분석에 2~3회)
  DAILY_AI_LIMIT     (선택) 서버 전체 하루 AI 요청 상한 (요금 보호), 기본 300
  NAVER_CLIENT_ID / NAVER_CLIENT_SECRET (선택) 네이버 쇼핑 검색
  CF_ACCOUNT_ID / CF_API_TOKEN (선택) Cloudflare Workers AI — AI 예상 이미지 (무료 하루 10,000 뉴런)
  RENDER_PER_HOUR    (선택) IP 하나가 한 시간에 만들 수 있는 예상 이미지 수, 기본 6
  RENDER_DAILY       (선택) 서버 전체 하루 예상 이미지 상한, 기본 60
"""
import hashlib
import json
import os
import threading
import time
from collections import OrderedDict, defaultdict, deque
from datetime import date

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

import llm
import netsafe
import render as ai_render
import vma_brand

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATIC = os.path.join(ROOT, "static")
MAX_BODY = 64_000  # 요청 본문 상한 (바이트)
RATE_PER_HOUR = int(os.environ.get("RATE_PER_HOUR", "30"))
IMG_PER_HOUR = int(os.environ.get("IMG_PER_HOUR", "40"))
DAILY_AI_LIMIT = int(os.environ.get("DAILY_AI_LIMIT", "300"))
RENDER_PER_HOUR = int(os.environ.get("RENDER_PER_HOUR", "6"))
RENDER_DAILY = int(os.environ.get("RENDER_DAILY", "60"))
RENDER_BODY = 3_600_000  # 예상 이미지 요청: 3D 화면 JPEG 포함
CACHE_TTL = int(os.environ.get("CACHE_TTL", str(24 * 3600)))

app = FastAPI(title="VMA — Visual Merchandising Agent", docs_url=None, redoc_url=None, openapi_url=None)
_lock = threading.Lock()


# ------------------------------------------------------------ 사용량 제한
_hits = defaultdict(deque)  # (ip, 종류) → 요청 시각들
_daily = {"day": date.today(), "n": 0}
_rdaily = {"day": date.today(), "n": 0}


def _client_ip(request: Request):
    return request.client.host if request.client else "?"


def _rate_ok(ip, kind, per_hour):
    now = time.time()
    with _lock:
        q = _hits[(ip, kind)]
        while q and now - q[0] > 3600:
            q.popleft()
        if len(q) >= per_hour:
            return False
        q.append(now)
        return True


def _daily_ok(d=None, limit=None):
    d = _daily if d is None else d
    limit = DAILY_AI_LIMIT if limit is None else limit
    with _lock:
        if d["day"] != date.today():
            d.update(day=date.today(), n=0)
        if d["n"] >= limit:
            return False
        d["n"] += 1
        return True


# ------------------------------------------------------------ 결과 캐시 (같은 입력 → 저장된 결과)
_cache = OrderedDict()
CACHE_MAX = 500


def _key(kind, q):
    return kind + ":" + hashlib.sha256(json.dumps(q, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def _cache_get(k):
    with _lock:
        v = _cache.get(k)
        if v and time.time() - v[0] < CACHE_TTL:
            _cache.move_to_end(k)
            return v[1]
        _cache.pop(k, None)
        return None


def _cache_put(k, val):
    with _lock:
        _cache[k] = (time.time(), val)
        _cache.move_to_end(k)
        while len(_cache) > CACHE_MAX:
            _cache.popitem(last=False)


# ------------------------------------------------------------ 공통 처리
def _err(code, msg):
    return JSONResponse({"error": msg}, status_code=code)


async def _body(request: Request, limit=MAX_BODY):
    raw = await request.body()
    if len(raw) > limit:
        raise ValueError("요청이 너무 커요")
    q = json.loads(raw or b"{}")
    if not isinstance(q, dict):
        raise ValueError("잘못된 요청이에요")
    return q


def _run(kind, request, q, fn, per_hour, uses_ai=True, fail_msg="처리에 실패했어요"):
    k = _key(kind, q)
    hit = _cache_get(k)
    if hit is not None:
        return JSONResponse(hit)
    if not _rate_ok(_client_ip(request), kind if not uses_ai else "ai", per_hour):
        return _err(429, "요청이 너무 잦아요. 잠시 뒤 다시 시도해 주세요")
    if uses_ai and not _daily_ok():
        return _err(503, "오늘 사용량이 모두 찼어요. 내일 다시 시도해 주세요")
    try:
        out = fn()
    except (ValueError, netsafe.BlockedURL) as e:
        return _err(400, str(e))
    except llm.LLMError as e:
        return _err(502, str(e))
    except Exception as e:  # 예기치 못한 오류: 내용은 서버 로그에만
        print(f"[{kind}] {type(e).__name__}: {e}", flush=True)
        return _err(502, fail_msg)
    _cache_put(k, out)
    return JSONResponse(out)


# ------------------------------------------------------------ API
@app.post("/vma/brand")
async def brand(request: Request):
    try:
        q = await _body(request)
    except ValueError as e:
        return _err(400, str(e))
    args = (str(q.get("brand") or ""), str(q.get("concept") or ""), str(q.get("site") or ""))
    return await _threaded(_run, "brand", request, {"b": args}, lambda: vma_brand.brand_agent(*args), RATE_PER_HOUR,
                           fail_msg="상품 정리에 실패했어요")


@app.post("/vma/value")
async def value(request: Request):
    try:
        q = await _body(request)
    except ValueError as e:
        return _err(400, str(e))
    return await _threaded(_run, "value", request, q, lambda: vma_brand.value_agent(q.get("brand"), q.get("concept"), q.get("categories")),
                           RATE_PER_HOUR, fail_msg="값어치 추정에 실패했어요")


@app.post("/vma/concept")
async def concept(request: Request):
    try:
        q = await _body(request)
    except ValueError as e:
        return _err(400, str(e))
    return await _threaded(_run, "concept", request, q, lambda: vma_brand.concept_agent(q), RATE_PER_HOUR,
                           fail_msg="가치 축 추정에 실패했어요")


@app.post("/vma/material")
async def material(request: Request):
    try:
        q = await _body(request)
    except ValueError as e:
        return _err(400, str(e))
    return await _threaded(_run, "material", request, q, lambda: vma_brand.material_agent(q), RATE_PER_HOUR,
                           fail_msg="소재 만들기에 실패했어요")


@app.post("/vma/render")
async def render_view(request: Request):
    """3D 배치 화면 → 실사 예상 이미지. 결과가 크므로 캐시하지 않고, 하루 상한을 따로 둔다."""
    try:
        q = await _body(request, RENDER_BODY)
    except ValueError as e:
        return _err(400, str(e))
    if not ai_render.configured():
        return _err(503, "AI 예상 이미지는 아직 준비 중이에요 (서버에 Cloudflare 키가 없어요)")
    if not _rate_ok(_client_ip(request), "render", RENDER_PER_HOUR):
        return _err(429, "예상 이미지는 한 시간에 %d장까지예요. 잠시 뒤 다시 시도해 주세요" % RENDER_PER_HOUR)
    if not _daily_ok(_rdaily, RENDER_DAILY):
        return _err(503, "오늘 예상 이미지 사용량이 모두 찼어요. 내일 다시 시도해 주세요")

    def go():
        try:
            return JSONResponse(ai_render.render(q))
        except ValueError as e:
            return _err(400, str(e))
        except ai_render.RenderError as e:
            return _err(502, str(e))
        except Exception as e:
            print(f"[render] {type(e).__name__}: {e}", flush=True)
            return _err(502, "예상 이미지 만들기에 실패했어요")
    return await _threaded(go)


@app.post("/vma/images")
async def images(request: Request):
    try:
        q = await _body(request)
    except ValueError as e:
        return _err(400, str(e))
    return await _threaded(_run, "images", request, q,
                           lambda: vma_brand.product_images(q.get("brand"), (q.get("products") or [])[:20], q.get("site", "")),
                           IMG_PER_HOUR, uses_ai=False, fail_msg="사진을 찾지 못했어요")


@app.get("/healthz")
def healthz():
    return {"ok": True, "model": llm.MODEL, "key": bool(os.environ.get("GROQ_API_KEY")), "render": ai_render.configured()}


async def _threaded(fn, *a, **kw):
    """느린 자료 수집 · 모델 호출을 이벤트 루프 밖 스레드에서."""
    from starlette.concurrency import run_in_threadpool
    return await run_in_threadpool(fn, *a, **kw)


@app.middleware("http")
async def no_store_api(request: Request, call_next):
    resp = await call_next(request)
    if request.url.path.startswith("/vma/"):
        resp.headers["Cache-Control"] = "no-store"
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    return resp


app.mount("/", StaticFiles(directory=STATIC, html=True), name="static")
