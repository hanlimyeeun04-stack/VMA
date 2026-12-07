FROM python:3.12-slim
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
COPY static ./static
ENV PORT=8000
# Render · Railway 등은 PORT 환경 변수를 넣어 준다. 프록시 뒤 실제 접속 IP를 쓰려고 --proxy-headers.
CMD ["sh", "-c", "uvicorn main:app --app-dir app --host 0.0.0.0 --port ${PORT} --proxy-headers --forwarded-allow-ips='*'"]
