# CraftMyFunnel Architecture Diagram

These diagrams show how the code is layered and how leads, signals and messages move through it. For what runs where, see [Runtime Topology](../README.md#runtime-topology) in the README. To export an image, paste a `mermaid` block into the Mermaid Live Editor.

## Layered System Design

```mermaid
flowchart TB
    subgraph L0["Layer 0 - Actors and Channels"]
        browser[Authenticated Browser User]
        visitor[Anonymous Landing Visitor]
        prospect[Email or LinkedIn Prospect]
        operator[Internal Operator]
        extension[Chrome Extension Operator]
        webhook[External Webhook Sender]
    end

    subgraph L1["Layer 1 - Delivery and Routing"]
        webIngress[Web Ingress]
        apiIngress[API Ingress]
        nextMiddleware[Next Proxy Middleware]
        publicRoutes[Public Route Allowlist]
        apiProxy["Web /api/proxy/*"]
        corsRateLimit[CORS and Rate Limit Controls]
    end

    subgraph L2["Layer 2 - Web Experience"]
        marketing["Public Website, apps/site"]
        authPages[Auth and Account Pages]
        dashboard[Dashboard Shell]
        setupWizard[Setup Wizard]
        campaignUi[Campaign UI]
        landingAgentUi[Landing Agent UI]
        intelDashboard[Netjana Intel Dashboard]
        publishedPages["Published Pages /p/:slug"]
    end

    subgraph L3["Layer 3 - API Runtime Boundary"]
        fastify[Fastify Server]
        routeLoader[Filesystem Route Loader]
        routeAdapter[Next-style Route Adapter]
        requestAuth[Request-aware Auth Context]
        responseBridge[Response and Cookie Bridge]
    end

    subgraph L4["Layer 4 - Application Services"]
        campaignApis[Campaign APIs]
        landingApis[Landing Agent APIs]
        intelApis[Intel and Webhook APIs]
        sequenceApis[Sequence and Channel APIs]
        setupApis[Setup APIs]
        billingApis[Billing APIs]
        analyticsApis[Analytics APIs]
        extensionApis[Extension APIs]
        adminApis[Admin APIs]
    end

    subgraph L5["Layer 5 - Domain Modules"]
        campaigns[Campaign Domain]
        leads[Lead Domain]
        landingAgent[Landing Agent Domain]
        intel[Intel and Signal Domain]
        sequences[Sequence and Channel Domain]
        rag[RAG and Knowledge Domain]
        workflows[Workflow Domain]
        inbox[Inbox Domain]
        governance[Governance Domain]
        settings[Settings Domain]
    end

    subgraph L6["Layer 6 - AI and Automation"]
        promptBuilders[Prompt Builders and Review-Ready Drafts]
        modelGateway[Model Gateway]
        guardrails[Guardrails and Policy Checks]
        eventStore[Learning Event Store]
        workers[Workers and Schedulers]
        netjanaPipeline[Netjana Normalize, Score, Match]
        emailComposer[Signal-Aware Email Composer]
        channelWorkers[Approval-First Email and LinkedIn Task Workers]
        adapters[Enrichment and CRM Adapters]
    end

    subgraph L7["Layer 7 - Data Access and Persistence"]
        prisma[Prisma Client]
        postgres[(Postgres)]
        redis[(Redis Optional)]
        signalStore[(ShadowSignal, ScrapingJob, Job Rows)]
        knowledge[(Knowledge Items and Assets)]
        audit[(Audit and System Events)]
    end

    subgraph L8["Layer 8 - External Integrations"]
        llm[LLM Providers]
        netjanaProvider[Netjana / CraftMyFunnel Intel]
        smtp[Gmail, SMTP and Resend]
        linkedin["LinkedIn, sent by a person"]
        payments[Razorpay and Dodo Payments]
        crm[CRM and Enrichment Providers]
    end

    subgraph L9["Layer 9 - Optional Private Edge"]
        edgeApi[FastAPI Edge Runtime]
        hardware[Hardware or Private Execution Context]
    end

    browser --> webIngress
    visitor --> webIngress
    visitor --> marketing
    smtp --> prospect
    linkedin --> prospect
    operator --> webIngress
    extension --> webIngress
    webhook --> apiIngress
    netjanaProvider --> apiIngress

    webIngress --> nextMiddleware
    apiIngress --> fastify
    nextMiddleware --> publicRoutes
    nextMiddleware --> corsRateLimit
    corsRateLimit --> authPages
    corsRateLimit --> dashboard
    corsRateLimit --> setupWizard
    corsRateLimit --> campaignUi
    corsRateLimit --> landingAgentUi
    corsRateLimit --> intelDashboard
    corsRateLimit --> publishedPages

    dashboard --> apiProxy
    setupWizard --> apiProxy
    campaignUi --> apiProxy
    landingAgentUi --> apiProxy
    intelDashboard --> apiProxy
    publishedPages --> apiProxy
    extension --> apiProxy

    apiProxy --> fastify
    fastify --> routeLoader
    routeLoader --> routeAdapter
    routeAdapter --> requestAuth
    routeAdapter --> responseBridge

    requestAuth --> campaignApis
    requestAuth --> landingApis
    requestAuth --> intelApis
    requestAuth --> sequenceApis
    requestAuth --> setupApis
    requestAuth --> billingApis
    requestAuth --> analyticsApis
    requestAuth --> extensionApis
    requestAuth --> adminApis

    campaignApis --> campaigns
    landingApis --> landingAgent
    intelApis --> intel
    sequenceApis --> sequences
    setupApis --> settings
    billingApis --> settings
    analyticsApis --> campaigns
    extensionApis --> workflows
    adminApis --> governance

    campaigns --> promptBuilders
    landingAgent --> promptBuilders
    intel --> netjanaPipeline
    intel --> rag
    sequences --> channelWorkers
    rag --> modelGateway
    workflows --> workers
    inbox --> eventStore
    governance --> guardrails
    leads --> adapters

    promptBuilders --> modelGateway
    netjanaPipeline --> eventStore
    netjanaPipeline --> emailComposer
    emailComposer --> modelGateway
    modelGateway --> guardrails
    workers --> eventStore
    channelWorkers --> eventStore
    adapters --> eventStore

    campaigns --> prisma
    leads --> prisma
    landingAgent --> prisma
    intel --> prisma
    sequences --> prisma
    rag --> prisma
    workflows --> prisma
    governance --> prisma
    settings --> prisma

    prisma --> postgres
    netjanaPipeline --> signalStore
    workers --> signalStore
    signalStore --> postgres
    fastify -. cache and rate limits .-> redis
    modelGateway --> llm
    channelWorkers --> smtp
    channelWorkers --> linkedin
    billingApis --> payments
    adapters --> crm
    landingAgent --> knowledge
    intel --> knowledge
    governance --> audit

    modelGateway -. optional private execution .-> edgeApi
    edgeApi --> hardware
```

## Layer Responsibilities

| Layer | Name | Responsibilities |
| --- | --- | --- |
| 0 | Actors and Channels | Browser users, anonymous visitors, email/LinkedIn prospects, operators, extension users, webhook senders |
| 1 | Delivery and Routing | Public path allowlist, API proxying, direct API ingress, middleware, CORS, rate limits, route protection |
| 2 | Web Experience | The public website (`apps/site`), and in `apps/web` the Next.js pages, dashboard shells, setup wizard, Intel dashboard, landing-agent UI, public landing rendering |
| 3 | API Runtime Boundary | Fastify server, route loading, dynamic route params, response header/cookie bridge |
| 4 | Application Services | Route handlers for campaigns, landing-agent, intel/webhooks, setup, billing, analytics, extension, admin |
| 5 | Domain Modules | Campaigns, leads, landing-agent, intel/signals, knowledge, workflows, inbox, governance, settings |
| 6 | AI and Assisted Workflows | Prompt construction, Netjana normalization/scoring/matching, model gateway, signal-aware email composer, guardrails, approval-first workers, event store |
| 7 | Data Access and Persistence | Prisma, Postgres, ShadowSignal/ScrapingJob/Job rows, optional Redis, knowledge assets, audit/system events |
| 8 | External Integrations | Netjana/CraftMyFunnel Intel, LLMs, email, LinkedIn (a person sends), payments, CRM/enrichment |
| 9 | Optional Private Edge | Edge FastAPI, private execution context, hardware-backed tasks |

## Request Lifecycle

```mermaid
sequenceDiagram
    autonumber
    actor Client as Browser or Extension
    participant MW as Next Middleware
    participant Web as apps/web
    participant Proxy as /api/proxy
    participant API as Fastify Route Adapter
    participant Auth as Request Auth Context
    participant Service as Domain Service
    participant Prisma as Prisma
    participant DB as Postgres
    participant Ext as External Provider

    Client->>MW: Request page or API path
    MW->>MW: Apply public allowlist, feature gates, rate limits
    MW->>Web: Render page or route handler
    Web->>Proxy: Forward API request with cookies and headers
    Proxy->>API: Forward to apps/api route
    API->>Auth: Resolve user, team, role, workspace cookie
    Auth-->>API: Authorized request context
    API->>Service: Validate payload and call domain service
    Service->>Prisma: Read or write system state
    Prisma->>DB: Query transaction
    Service->>Ext: Optional AI, email, CRM, payment, or edge call
    Service-->>API: Typed result or API error
    API-->>Proxy: NextResponse-compatible response
    Proxy-->>Web: Response body, status, headers
    Web-->>Client: Rendered UI or JSON response
```

## Control Plane And Data Plane

```mermaid
flowchart LR
    subgraph control["Control Plane"]
        auth[Auth and Session Policy]
        rbac[Team RBAC]
        featureFlags[Feature Flags]
        governance[Governance Policies]
        audit[Audit Logs]
        observability[Health, Metrics, Client Errors]
    end

    subgraph data["Data Plane"]
        leadData[Leads and Accounts]
        signalData[Netjana Signals and Intel Knowledge]
        campaignData[Campaigns and Variants]
        landingData[Landing Campaigns, Pages, Leads, Events]
        knowledgeData[Knowledge Bases and Assets]
        billingData[Plans, Credits, Payments]
        workflowData[Jobs, Workflows, Schedules]
    end

    subgraph execution["Execution Plane"]
        routeHandlers[Route Handlers]
        domainServices[Domain Services]
        workers[Workers]
        aiCalls[AI Draft and Review Support]
        emailSends[Approved Email Sends]
        linkedinActions[LinkedIn Tasks for a Person]
        edgeTasks[Optional Edge Tasks]
    end

    auth --> routeHandlers
    rbac --> routeHandlers
    featureFlags --> routeHandlers
    governance --> domainServices
    domainServices --> audit
    routeHandlers --> observability
    workers --> observability

    routeHandlers --> domainServices
    domainServices --> leadData
    domainServices --> signalData
    domainServices --> campaignData
    domainServices --> landingData
    domainServices --> knowledgeData
    domainServices --> billingData
    workers --> workflowData

    domainServices --> aiCalls
    domainServices --> emailSends
    workers --> linkedinActions
    domainServices -. private optional .-> edgeTasks
```

## Platform Runtime

```mermaid
flowchart TB
    %% External actors
    browser[User Browser]
    publicVisitor[Anonymous Landing Page Visitor]
    admin[Operator or Admin]

    %% Public website
    site["apps/site - Public Website"]

    %% Web app
    subgraph web["apps/web - Next.js"]
        authPages[Sign-in and Account Pages]
        dashboard[Authenticated Dashboard]
        setup[Setup Wizard]
        intelPage["/intel Netjana Dashboard"]
        landingUi[Landing Agent UI]
        publicLanding["/p/[slug] Public Pages"]
        proxy["/api/proxy/* Route Handler"]
        middleware[Proxy Middleware and Rate Limits]
    end

    %% API app
    subgraph api["apps/api - Fastify + Next-style route adapter"]
        routeLoader[Filesystem Route Loader]
        authContext[Request-aware Auth Context]
        coreApi[Core Campaign, Lead, Billing, Analytics APIs]
        landingApi[Landing Agent APIs]
        intelApi[Netjana Webhook and Intel APIs]
        sequenceApi[Sequence and Review-First Channel APIs]
        governance[Governance, Approval, Audit]
        workers[Workers, fed by a Postgres job queue]
    end

    %% Optional edge
    subgraph edge["apps/edge-fastapi - Optional Private Edge Runtime"]
        edgeApi[Edge Execution APIs]
        hardware[Hardware or Private Execution Context]
    end

    %% Shared code
    subgraph shared["packages/* and shared contracts"]
        schemas[Shared Types and Schemas]
        ui[Shared UI Patterns]
        config[Shared Config and Scripts]
    end

    %% Persistence and infrastructure
    subgraph infra["Infrastructure"]
        postgres[(Postgres)]
        redis[(Redis - optional cache and rate limits)]
        signalRows[(ShadowSignal, ScrapingJob, Job rows)]
        objectStore[(Uploaded Assets and Knowledge Items)]
    end

    %% External services
    subgraph external["External Providers"]
        llm[LLM Providers]
        netjana[Netjana / CraftMyFunnel Intel]
        email[Gmail, SMTP and Resend]
        linkedIn["LinkedIn, sent by a person"]
        payments[Razorpay and Dodo Payments]
        crm[CRM and Enrichment Providers]
    end

    browser --> middleware
    publicVisitor --> site
    site -->|public APIs| middleware
    publicVisitor --> middleware
    admin --> middleware
    middleware --> authPages
    middleware --> dashboard
    middleware --> setup
    middleware --> intelPage
    middleware --> landingUi
    middleware --> publicLanding

    dashboard --> proxy
    setup --> proxy
    intelPage --> proxy
    landingUi --> proxy
    publicLanding --> proxy
    proxy --> routeLoader
    netjana --> routeLoader

    routeLoader --> authContext
    routeLoader --> coreApi
    routeLoader --> landingApi
    routeLoader --> intelApi
    routeLoader --> sequenceApi
    routeLoader --> governance

    coreApi --> postgres
    landingApi --> postgres
    intelApi --> postgres
    intelApi --> signalRows
    sequenceApi --> workers
    governance --> postgres
    workers --> postgres
    signalRows --> postgres
    coreApi -. graceful degradation .-> redis
    landingApi --> objectStore
    intelApi --> objectStore

    coreApi --> llm
    landingApi --> llm
    intelApi --> llm
    coreApi --> email
    workers --> email
    workers -->|creates a task| linkedIn
    coreApi --> payments
    coreApi --> crm

    coreApi -. private optional .-> edgeApi
    edgeApi --> hardware

    web -. imports .-> shared
    api -. imports .-> shared
```

## Buyer Signal To Outreach Flow

Signals arrive through the Intel webhook and are matched to a lead. A matched signal raises that lead's score and context. An unmatched one waits on `/intel`, where a person can turn it into a lead. Only signals that are safe for automation and hot (or at least 75% strong) queue a follow-up draft, and that draft waits for approval.

```mermaid
flowchart TB
    subgraph source["External Signal Source"]
        netjana["Netjana / CraftMyFunnel Intel<br/>LEAD_CARD_READY, SIGNAL_INGESTED, INTENT_UPDATED"]
    end

    subgraph ingest["API Ingest And Trust Boundary"]
        webhookRoute["POST /webhooks/netjana-intel"]
        checks["Check key, source and payload,<br/>and the signature when configured"]
        normalizer["netjanaIntelService<br/>normalize, score, match, trust"]
    end

    subgraph persisted["Stored Intelligence"]
        shadowSignal[(ShadowSignal<br/>matched or unmatched)]
        intelKb[(Knowledge Base: trusted signals)]
        jobQueue[(Job: INTEL_FOLLOWUP_REFRESH)]
    end

    subgraph review["Reviewed By A Person"]
        intelDashboard["/intel dashboard"]
        createLead["Create Lead"]
        approvals[Approvals]
        linkedinTask[LinkedIn task with suggested text]
    end

    lead[(Lead: score, market context)]
    emailEvents[(Email.openedAt, Email.clickedAt)]
    scoring["LeadScoringService<br/>keeps the higher score"]
    followupWorker[intel-followup-worker]
    composer[Email composer]
    sequenceWorker[SEQUENCE_ACTION worker]
    emailService[EmailService]
    linkedin[LinkedIn]

    netjana --> webhookRoute --> checks --> normalizer
    normalizer --> shadowSignal
    normalizer -->|matched| lead
    normalizer -->|trusted| intelKb
    normalizer -->|"safe, and hot or at least 75% strong"| jobQueue

    shadowSignal --> intelDashboard
    intelDashboard -->|unmatched| createLead --> lead

    jobQueue --> followupWorker --> composer
    intelKb --> composer
    lead --> composer
    lead --> sequenceWorker --> composer
    composer --> approvals
    approvals -->|email approved| emailService
    sequenceWorker -->|LinkedIn text| approvals
    approvals -->|LinkedIn text approved| linkedinTask
    linkedinTask -->|sent by hand| linkedin

    emailService --> emailEvents --> scoring --> lead
```

Two switches change this picture. With the stage rules on, a lead's score is its own points, which fade over time, instead of "keep the higher score". With per-message approval turned off for a team, AI-written email goes out, and LinkedIn text becomes a task, without waiting, unless a check holds it.

## Landing, Email, And LinkedIn Lead/Event Loop

```mermaid
flowchart LR
    subgraph landing["Landing Agent Funnel"]
        user[Authenticated User]
        start["AI brief and wireframe, or a template"]
        editor[Constrained editor]
        publish[Publish]
        publicPage["/p/:slug"]
        landingLead[(LandingLead)]
        landingEvent[(LandingEvent)]
    end

    subgraph intake["Lead Intake"]
        intakeJob[landing_lead_intake worker]
        lead[(Lead)]
        activity[(Activity and events)]
    end

    subgraph intel["Buyer Signals"]
        signals[(ShadowSignal)]
        signalKb[(Trusted signal knowledge)]
    end

    subgraph outreach["Outreach"]
        draft[AI draft]
        approval[Human approval]
        emailSend[Email send]
        linkedinTask[LinkedIn task for a person]
    end

    user --> start --> editor --> publish --> publicPage
    publicPage --> landingLead
    publicPage --> landingEvent
    landingLead -->|queued job| intakeJob
    intakeJob -->|create or merge| lead
    landingEvent --> activity

    signals --> lead
    signalKb --> draft
    lead --> draft
    draft --> approval --> emailSend --> activity
    approval --> linkedinTask --> activity
```

## Landing Agent Funnel

```mermaid
sequenceDiagram
    autonumber
    actor User as Authenticated User
    participant Web as apps/web Landing Agent UI
    participant Proxy as /api/proxy
    participant API as apps/api landing-agent routes
    participant AI as LLM Provider
    participant DB as Postgres
    actor Visitor as Anonymous Visitor

    User->>Web: Create landing campaign prompt
    Web->>Proxy: POST /landing-agent/campaigns
    Proxy->>API: Forward authenticated request
    API->>DB: Create LandingCampaign

    User->>Web: Add text or PDF context
    Web->>Proxy: POST /landing-agent/campaigns/:id/assets
    Proxy->>API: Forward asset payload
    API->>DB: Store LandingAsset

    User->>Web: Generate brief
    Web->>Proxy: POST /landing-agent/campaigns/:id/brief
    API->>AI: Ask for review-ready challenge, solution, benefit
    API->>DB: Persist brief fields

    User->>Web: Generate wireframes
    Web->>Proxy: POST /landing-agent/campaigns/:id/wireframes
    API->>AI: Ask for 3 constrained campaign funnel options
    API->>DB: Store LandingWireframeOption rows

    User->>Web: Select and edit wireframe
    Web->>Proxy: PUT /landing-agent/campaigns/:id/editor-state
    API->>DB: Sanitize and save rendered JSON

    User->>Web: Publish page
    Web->>Proxy: POST /landing-agent/campaigns/:id/publish
    API->>DB: Mark LandingPage published
    API->>DB: Write audit event

    Visitor->>Web: Open /p/:slug
    Web->>Proxy: GET /landing-agent/public/:slug/page
    API->>DB: Read published LandingPage
    Web-->>Visitor: Render public page

    Visitor->>Web: Submit lead form or page event
    Web->>Proxy: POST /landing-agent/public/:slug/lead or event
    API->>DB: Store LandingLead and LandingEvent, queue landing_lead_intake
    Note over API,DB: A worker creates the Lead or merges it into an existing one
```

## AI Guardrails, Token, And Credit Enforcement

```mermaid
flowchart TB
    client[Web or API Client]
    route[AI Draft, Review, or Email Generation Route]
    auth[Auth and Team Context Check]
    inputLimits[Route Input Length Limits]
    aiGuard[aiInputGuardrails enforceAIPromptPolicy]
    creditReserve[Atomic credit reservation]
    model[LLM Provider]
    usageLog[LLMUsageLog tokensIn tokensOut cost]
    creditSettle[Usage settlement or refund]
    outputBound[Surface Output Bounds]
    response[Response 200 or 400 401 402]

    client --> route
    route --> auth
    auth --> inputLimits
    inputLimits --> aiGuard
    aiGuard --> creditReserve
    creditReserve --> model
    model --> usageLog
    usageLog --> creditSettle
    creditSettle --> outputBound
    outputBound --> response
```

### Current Hardening Notes (2026-04)

- Legacy queue endpoints are authenticated, team-scoped, and claim-aware (`/queue/pending`, `/queue/result`).
- Agentic RAG campaign scoping now resolves campaign id correctly before search.
- Helper/chat/email/landing generation paths enforce size budgets and prompt-policy checks.
- AI generation with chargeable team contexts uses atomic reservation and usage settlement.
- Embedding requests now go through the guarded billing and usage-log path.
- Landing HTML is sanitized before public render to reduce stored-XSS exposure.
- Sensitive config and governance routes now require elevated team roles and redact secrets on setup/status responses.
