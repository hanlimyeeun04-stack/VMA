"""공개 서버용 안전한 HTTP GET.

사용자가 넣은 '브랜드 사이트' 주소를 서버가 대신 읽어 오므로, 그 주소로 서버 내부망
(127.0.0.1 · 10.x · 192.168.x · 클라우드 메타데이터 169.254.169.254 등)을 찌르지 못하게 막는다.
리다이렉트도 한 단계마다 다시 검사한다.
"""
import ipaddress
import socket
import urllib.parse
import os
import time
import urllib.error
import urllib.request

# 위키백과 등은 연락처 없는 봇을 자주 막는다 → 배포 후 사이트 주소를 VMA_USER_AGENT에 넣어 두면 좋다
UA = os.environ.get("VMA_USER_AGENT", "VMA-brand-agent/1.0 (student portfolio project; brand research for store design)")
MAX_REDIRECTS = 4


class BlockedURL(ValueError):
    pass


def check_url(url):
    p = urllib.parse.urlparse(url)
    if p.scheme not in ("http", "https"):
        raise BlockedURL("http/https 주소만 읽을 수 있어요")
    host = p.hostname
    if not host:
        raise BlockedURL("주소에 도메인이 없어요")
    if p.port not in (None, 80, 443):
        raise BlockedURL("기본 포트(80/443) 주소만 읽을 수 있어요")
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror:
        raise BlockedURL("도메인을 찾을 수 없어요")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0].split("%")[0])
        if not ip.is_global or ip.is_multicast:
            raise BlockedURL("내부망 주소는 읽을 수 없어요")
    return url


class _SafeRedirect(urllib.request.HTTPRedirectHandler):
    max_redirections = MAX_REDIRECTS

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_opener = urllib.request.build_opener(_SafeRedirect)


def get(url, timeout=10, limit=400_000, headers=None):
    check_url(url)
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "ko,en;q=0.8", **(headers or {})})
    for attempt in range(3):
        try:
            with _opener.open(req, timeout=timeout) as r:
                raw = r.read(limit)
                cs = r.headers.get_content_charset() or "utf-8"
            return raw.decode(cs, "replace")
        except urllib.error.HTTPError as e:
            if e.code != 429 or attempt == 2:  # 요청이 몰렸다는 답이면 잠깐 쉬었다 다시
                raise
            wait = e.headers.get("Retry-After", "")
            time.sleep(min(5.0, float(wait)) if wait.replace(".", "", 1).isdigit() else 1.5 * (attempt + 1))
