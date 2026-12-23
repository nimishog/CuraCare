# CuraCare architecture

## System overview

Production runs in AWS Singapore (`ap-southeast-1`), next to the Neon database
(Neon has no Mumbai region); the portals are served by Vercel's CDN.

```mermaid
flowchart LR
    subgraph users["Users"]
        patient(["Patient"])
        doctor(["Doctor"])
        admin(["Administrator"])
        hadmin(["Hospital admin"])
    end

    subgraph vercel["Vercel (static, CDN)"]
        citizen["citizen-web<br/>check-in (typed or spoken) · history · assistant"]
        provider["provider-web<br/>review queue · patients"]
        adminweb["admin-web<br/>analytics · facilities · admins"]
        hospitalweb["hospital-web<br/>operations · doctors · departments"]
    end


    subgraph aws["AWS (scales to zero)"]
        api["API Lambda<br/>Express · Function URL"]
        wsapi["API Gateway<br/>WebSocket API"]
        wsfn["WebSocket Lambda"]
        sched["EventBridge Scheduler<br/>one-off per emergency"]
        jobs["Jobs Lambda<br/>escalation"]
        ai["AI Lambda<br/>FastAPI · Mangum"]
    end

    subgraph data["Neon (serverless Postgres)"]
        pg[("PostgreSQL<br/>row-level security<br/>pgvector · HNSW")]
    end

    gemini["Gemini<br/>speech to text · structuring · triage<br/>embeddings · RAG"]
    gmail["Gmail SMTP<br/>sign-in codes"]

    patient --> citizen
    doctor --> provider
    admin --> adminweb
    hadmin --> hospitalweb

    vercel -- "HTTPS + session token" --> api
    vercel -. "live alerts (WebSocket)" .- wsapi
    wsapi --> wsfn

    api -- "per-request RLS context" --> pg
    wsfn --> pg
    jobs --> pg
    api -- "internal API key" --> ai
    ai --> gemini
    api --> gmail
    api -- "schedule escalation" --> sched --> jobs
    api & jobs -- "push events" --> wsapi
```

## A patient asks the assistant about their records

Retrieval runs **through the patient's row-level-security context**, so the
vector search can only ever return that patient's own records, even if the
API code had a bug.

```mermaid
sequenceDiagram
    autonumber
    actor P as Patient
    participant W as citizen-web
    participant A as API Lambda
    participant DB as Postgres (RLS + pgvector)
    participant AI as AI service
    participant G as Gemini

    P->>W: "What did I get for my stomach?"
    W->>A: POST /api/citizen/chat (session token)
    A->>DB: app_auth_session(sha256(token)): session + role, one statement
    A->>AI: embed question
    AI->>G: embedding (768-d)
    G-->>AI: vector
    AI-->>A: vector
    A->>DB: SET app.role='patient', app.patient_id=…<br/>nearest records by cosine distance
    Note over DB: RLS policy filters rows to<br/>this patient before ranking
    DB-->>A: top records (own only)
    A->>AI: answer from these records only
    AI->>G: grounded prompt
    G-->>AI: answer + cited record IDs
    AI-->>A: answer, citations
    A-->>W: answer + source visits
    W-->>P: answer with "Visit · date" chips
```

## A patient speaks an answer

Nothing is submitted by the recording itself: the transcript lands in the
answer box, and the patient sends it like a typed answer, so the red-flag
screen and intake steps are unchanged. The recording is never stored.

```mermaid
sequenceDiagram
    autonumber
    actor P as Patient
    participant W as citizen-web
    participant A as API Lambda
    participant AI as AI service
    participant G as Gemini

    P->>W: Speak your answer (up to 90 s)
    Note over W: silent recordings stop here<br/>(level never above silence)
    W->>A: POST /api/citizen/sessions/:id/transcribe<br/>(audio/webm or audio/mp4, max 3 MB)
    Note over A: own, in-progress check-in;<br/>daily AI allowance
    A->>AI: recording + check-in language
    AI->>G: transcribe word for word, in that language
    G-->>AI: {"speech": true, "text": "..."}
    AI-->>A: transcript ("" when no speech)
    A-->>W: text
    W-->>P: text in the answer box to check
    P->>W: Next
    W->>A: POST /answer (as if typed)
```

## An emergency during check-in

```mermaid
sequenceDiagram
    autonumber
    actor P as Patient
    participant A as API Lambda
    participant AI as AI service
    participant DB as Postgres
    participant WS as WebSocket API
    actor D as Doctors at the hospital
    participant S as EventBridge Scheduler
    participant J as Jobs Lambda

    P->>A: answer "severe chest pain since an hour"
    A->>AI: process intake
    Note over AI: red-flag screen first (phrasings,<br/>negation), then Gemini triage
    AI-->>A: emergency (screen or AI triage)
    A->>DB: session ESCALATED, create alert
    A->>WS: push emergency_alert
    WS-->>D: alert to every doctor at the hospital and its admins
    Note over D: no doctor is assigned automatically.<br/>Listed under "Open emergencies at your<br/>hospital" on each doctor's queue until taken
    A->>S: schedule check in 10 min (one-off)
    alt a doctor responds
        D->>WS: ack_emergency
        WS->>DB: alert is theirs, resolved
    else the hospital admin steps in
        Note over D: hospital panel: assign a doctor (it leaves<br/>everyone else's list) or close it
    else nobody has taken it after 10 min
        S->>J: escalate(alertId)
        J->>DB: mark unanswered (no doctor picked)
        J->>WS: push emergency_escalated
        WS-->>D: alert everyone at the hospital again
    end
```

## Someone asks to become an admin

Platform admins and hospital admins are requested the same way (from the
admin portal's or the hospital panel's sign-in page) and reviewed by a full
platform admin. Read-only admins, like the public demo account, can see
requests but not decide them.

```mermaid
sequenceDiagram
    autonumber
    actor R as Requester
    participant W as admin-web / hospital-web
    participant A as API Lambda
    participant DB as Postgres
    participant M as Gmail SMTP
    actor Ad as Full platform admins

    R->>W: name, email, reason (and hospital)
    W->>A: POST /api/auth/admin-access/send-otp
    A->>M: 6-digit code to the requester
    R->>W: code
    W->>A: POST /api/auth/admin-access/request
    A->>DB: AdminAccessRequest PENDING (system context only)
    A->>M: "X asked for access" to every full admin
    Ad->>A: Admins → Approve (or Reject with a note)
    A->>DB: create ADMIN, or HOSPITAL_ADMIN + profile,<br/>with no password; request APPROVED
    A->>M: decision to the requester
    R->>W: Forgot password? → sets a password, signs in
```

## Monorepo layout

| Path | What |
|---|---|
| `apps/citizen-web`, `apps/provider-web`, `apps/admin-web`, `apps/hospital-web` | React + Vite + Tailwind v4 portals |
| `apps/node-api` | Express + Prisma API, Lambda handlers, tests |
| `apps/ai-service` | FastAPI: intake structuring, triage, embeddings, RAG |
| `packages/ui` | Shared components (AppShell, PatientCard, ChatPanel, …) |
| `packages/config` | Theme tokens (dark default) and shared Vite config |
| `packages/sdk` | API, auth and realtime client |
| `infra/` | AWS SAM template and GitHub OIDC deploy role |
| `e2e/` | Playwright browser tests |

## Roles and row-level security

| Role (`app.role`) | Scope | Patient tables |
|---|---|---|
| `patient` | Own rows (`app.patient_id`) | Read/write own profile, sessions, records |
| `doctor` | Their patients (`app.doctor_id`) | Profiles and full history of patients in `DoctorPatient` (check-in assigned to them, visit they recorded, verified walk-in, emergency they responded to). Check-ins waiting unassigned in their hospital/department queue are visible, but not the patient's profile or history until they take the case. (The open-emergency list is read by the API in the `system` context, limited to their hospitals and to emergencies nobody has taken or that are theirs, without patient identity.) New visits only as themselves, for their patients. They cannot add `DoctorPatient` rows directly: only triggers and the `system` context do |
| `hospital_admin` | One hospital (`app.hospital_id`) | **Read-only** sessions, alerts and visits of that hospital; no patient profiles. Assigning/closing emergencies goes through API actions that verify ownership via this view, then write in the `system` context |
| `admin` | Platform | Read-only; the UI shows aggregates only. Facility changes, doctor approvals and admin access (approving platform and hospital admin requests, revoking admins) go through API actions that write in the `system` context, and accounts with `User.readOnly` (the public demo admin) are refused those. `AdminAccessRequest` is visible only to `system` |
| `system` | Internal jobs (auth, assignment, escalation, OTP) | Full |
