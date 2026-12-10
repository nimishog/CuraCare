# Firebase Auth emulator for local/docker development (no Java needed for auth).
FROM node:25-bookworm-slim
RUN npm install -g firebase-tools@15 --no-audit --no-fund && useradd --create-home emulator
WORKDIR /home/emulator
COPY firebase.json .firebaserc ./
RUN mkdir -p /data && chown emulator /data
USER emulator
EXPOSE 9099
# Accounts persist in /data (mounted volume) across restarts.
CMD ["sh", "-c", "firebase emulators:start --only auth --project demo-curacare --export-on-exit=/data $( [ -f /data/firebase-export-metadata.json ] && echo --import=/data )"]
