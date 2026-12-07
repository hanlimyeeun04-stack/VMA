"""Groq API 호출 (무료 플랜) — 로컬 Ollama 대신.

JSON 스키마를 주면 모델이 그 모양의 JSON만 답한다 (structured outputs, strict 모드).
키는 환경 변수 GROQ_API_KEY 에서 읽는다 (코드·브라우저에 두지 않는다).
무료 플랜은 한도를 넘으면 요금이 아니라 429 오류가 난다 → 사용자에게 '잠시 뒤 다시'로 안내.
"""
import copy
import json
import os
import threading

import groq

# strict 구조화 출력을 지원하는 모델 중 가장 큰 일반 모델
MODEL = os.environ.get("VMA_MODEL", "openai/gpt-oss-120b")
_client = None
_lock = threading.Lock()


class LLMError(RuntimeError):
    pass


def client():
    global _client
    with _lock:
        if _client is None:
            key = os.environ.get("GROQ_API_KEY")
            if not key:
                raise LLMError("서버에 Groq API 키(GROQ_API_KEY)가 설정되지 않았어요")
            _client = groq.Groq(api_key=key, timeout=120.0, max_retries=2)
        return _client


def _strict(schema):
    """strict 모드 규칙에 맞춘다: 모든 객체는 additionalProperties: false, 모든 칸은 required.
    숫자 범위(minimum/maximum)는 빼고, 받은 뒤 코드에서 잘라 맞춘다."""
    s = copy.deepcopy(schema)

    def walk(o):
        if isinstance(o, dict):
            o.pop("minimum", None)
            o.pop("maximum", None)
            if o.get("type") == "object" and "properties" in o:
                o["additionalProperties"] = False
                o["required"] = list(o["properties"].keys())
            for v in o.values():
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)

    walk(s)
    return s


def ask_json(prompt, schema, effort="medium", max_tokens=6000):
    """프롬프트 하나 → 스키마에 맞는 dict."""
    try:
        resp = client().chat.completions.create(
            model=MODEL,
            messages=[{"role": "user", "content": prompt}],
            response_format={"type": "json_schema", "json_schema": {"name": "vma", "strict": True, "schema": _strict(schema)}},
            reasoning_effort="low" if effort == "low" else "medium",
            temperature=0.2,
            max_completion_tokens=max_tokens,
        )
    except groq.AuthenticationError:
        raise LLMError("서버의 Groq API 키가 올바르지 않아요 (GROQ_API_KEY)")
    except groq.RateLimitError:
        raise LLMError("지금 무료 사용 한도가 찼어요. 1분쯤 뒤에 다시 시도해 주세요")
    except groq.BadRequestError as e:
        print(f"[llm] 400: {e}", flush=True)
        raise LLMError("모델이 요청 형식을 받지 않았어요. 다시 시도해 주세요")
    except groq.APIStatusError as e:
        raise LLMError(f"Groq API 오류 ({e.status_code})")
    except groq.APIConnectionError as e:
        print(f"[llm] connection: {e}", flush=True)
        raise LLMError("Groq API에 연결하지 못했어요")
    choice = resp.choices[0]
    if choice.finish_reason == "length":
        raise LLMError("답이 너무 길어 잘렸어요. 다시 시도해 주세요")
    try:
        return json.loads(choice.message.content or "")
    except json.JSONDecodeError:
        raise LLMError("모델 답을 읽지 못했어요")
