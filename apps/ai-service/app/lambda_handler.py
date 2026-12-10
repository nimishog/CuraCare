"""AWS Lambda entry point (ASGI adapter). Handler: app.lambda_handler.handler"""
from mangum import Mangum

from app.main import app

handler = Mangum(app, lifespan="off")
