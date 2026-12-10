# CuraCare AI service (FastAPI + Gemini/Groq).
# Build:  docker build -t curacare-ai apps/ai-service
FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /app
COPY requirements-lambda.txt .
RUN pip install -r requirements-lambda.txt "uvicorn[standard]>=0.32"
COPY app app
RUN useradd --system --uid 10001 app
USER app
EXPOSE 8001
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8001/health').status==200 else 1)"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8001", "--proxy-headers"]
