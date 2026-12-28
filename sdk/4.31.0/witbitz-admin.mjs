// Witbitz admin client — one file for your SERVER (https://witbitz.chat/docs/sdk#builder-calls). Never ship it in a page.

// spaces/public/sdk/4.31.0/googleFiles.js
var KINDS = {
  "docs.googleapis.com": { mime: "application/vnd.google-apps.document", path: /^\/v1\/documents\/([A-Za-z0-9_-]{20,120})(?=[/:?]|$)/, web: "document" },
  "sheets.googleapis.com": { mime: "application/vnd.google-apps.spreadsheet", path: /^\/v4\/spreadsheets\/([A-Za-z0-9_-]{20,120})(?=[/:?]|$)/, web: "spreadsheets" },
  "slides.googleapis.com": { mime: "application/vnd.google-apps.presentation", path: /^\/v1\/presentations\/([A-Za-z0-9_-]{20,120})(?=[/:?]|$)/, web: "presentation" }
};
var GOOGLE_FILE_HOSTS = Object.freeze(Object.keys(KINDS));
var FILE_SCOPE = "drive.file";

// spaces/public/sdk/4.31.0/connCatalog.js
var GCAL_PROVIDER = "prov_XE5FdiPdAx881HKs";
var MS365_PROVIDER = "prov_xouD22d6G3lFx5Y9";
var MS365_WORK_PROVIDER = "prov_199sKiTF18vDKjDv";
var MS365_PROVIDERS = [MS365_PROVIDER, MS365_WORK_PROVIDER].filter(Boolean);
var MS365_WORK_GRAPH_SCOPES = ["User.Read", "Chat.ReadWrite", "Team.ReadBasic.All", "Channel.ReadBasic.All", "ChannelMessage.Send", "ChannelMessage.Read.All", "Sites.Read.All"];
var MS365_GRAPH_SCOPES = ["Mail.ReadWrite", "Mail.Send", "Calendars.ReadWrite", "Files.ReadWrite"];
var MS_ADMIN_SCOPES = [...MS365_WORK_GRAPH_SCOPES, ...MS365_GRAPH_SCOPES];
var GDOCS_PROVIDER = "prov__8uFLfyJDzQh_vqs";
var GSHEETS_PROVIDER = "prov_c6OPzcwYgoV6M2vq";
var GSLIDES_PROVIDER = "prov_LVninKbS4MI__U-i";
var GFILES_PROVIDER = "prov_d8gCGAFueAhlF4QU";
var GOOGLE_PROVIDERS = [GCAL_PROVIDER, GDOCS_PROVIDER, GSHEETS_PROVIDER, GSLIDES_PROVIDER, GFILES_PROVIDER].filter(Boolean);
var GOOGLE_TENANT = "t_815e94f68944437592310c0b80861cd9";
var WIDE_ROWS = [
  { name: "Google Docs", kind: "oauth", tenant: GOOGLE_TENANT, provider: GDOCS_PROVIDER, host: "docs.googleapis.com", reads: "auto", desc: "Read a document you give the link to and, when you approve, add to it, change it or start a new one. It cannot look through your Drive.", cat: "Documents" },
  { name: "Google Sheets", kind: "oauth", tenant: GOOGLE_TENANT, provider: GSHEETS_PROVIDER, host: "sheets.googleapis.com", reads: "auto", desc: "Read the cells of a spreadsheet you give the link to and, when you approve, fill them in, add rows or start a new one. It cannot look through your Drive.", cat: "Documents" },
  { name: "Google Slides", kind: "oauth", tenant: GOOGLE_TENANT, provider: GSLIDES_PROVIDER, host: "slides.googleapis.com", reads: "auto", desc: "Read a presentation you give the link to and, when you approve, add slides, change its text or start a new one. It cannot look through your Drive.", cat: "Documents" }
];
var PICKED_ROWS = [
  { name: "Google Docs", kind: "oauth", tenant: GOOGLE_TENANT, provider: GFILES_PROVIDER, host: "docs.googleapis.com", scopeMark: FILE_SCOPE, pick: 1, reads: "auto", desc: "Read the documents you choose and, when you approve, add to them, change them or start a new one. It opens no other document.", cat: "Documents" },
  { name: "Google Sheets", kind: "oauth", tenant: GOOGLE_TENANT, provider: GFILES_PROVIDER, host: "sheets.googleapis.com", scopeMark: FILE_SCOPE, pick: 1, reads: "auto", desc: "Read the spreadsheets you choose and, when you approve, write cells, add rows or start a new one. It opens no other spreadsheet.", cat: "Documents" },
  { name: "Google Slides", kind: "oauth", tenant: GOOGLE_TENANT, provider: GFILES_PROVIDER, host: "slides.googleapis.com", scopeMark: FILE_SCOPE, pick: 1, reads: "auto", desc: "Read the presentations you choose and, when you approve, add slides, change their text or start a new one. It opens no other presentation.", cat: "Documents" }
];
var googleWorkspaceRows = (files = GFILES_PROVIDER) => files ? PICKED_ROWS.map((r) => ({ ...r, provider: files })) : WIDE_ROWS;
var GOOGLE_WORKSPACE_ROWS = googleWorkspaceRows();
var CATALOG = [
  // AN AGENT YOU SEND JOBS TO, not a service you sign in to (the owner, 2026-10-15: "Doesn't grokbot have a connector like
  // other connectors?" → "Yes"). Grok Bot takes MCP servers but offers none; what starts a run from outside is a routine's
  // trigger "When this webhook receives a request": an Endpoint https://grok.com/webhook/automation/<id> and a Signing
  // secret whsec_… — a SIGNED webhook (docs/signed-webhooks.md). Attached through grokRoutine.js; each call is approved.
  { name: "Grok Bot", kind: "webhook", host: "grok.com", desc: "Send a job to one of your Grok Bot routines \u2014 you approve each one.", cat: "Agents", png: "/icons/services/grok-bot.png" },
  // CLAUDE CODE (the owner, 2026-10-21: "Let's do Claude code"): the same kind as Grok Bot — a scheduled task's API trigger
  // (a bearer webhook on api.anthropic.com) takes the job, the run reports back through this Space's MCP address. The card and
  // what the room keeps come from jobAgents.js (docs/job-agents.md).
  { name: "Claude Code", kind: "webhook", host: "api.anthropic.com", desc: "Send a job to a Claude Code task in Anthropic's cloud \u2014 you approve each one.", cat: "Agents", png: "/icons/services/claude-code.png" },
  // AN AGENT THAT COMES TO YOU (the owner, 2026-10-15: "add a muse ai connector like we did for grokbot"). Meta's Muse takes
  // custom MCP connectors (streamable HTTP, a bearer key) but nothing can start a Muse task from outside — no webhook, no
  // public API (docs/outside-agents.md). So it is ONE way: Muse reaches a Space's private assistant through the Sentinel's
  // MCP door (message_member / get_reply), and a recurring Muse task asks that assistant for work. Set up by connectionsSheet.js openMuse.
  { name: "Muse", kind: "agent", host: "meta.ai", desc: "Let Meta's Muse work with this Space's assistant \u2014 it asks for jobs and sends back the results.", cat: "Agents", png: "/icons/services/muse.png" },
  // OpenAI's Dots (the owner, 2026-10-15: "OpenAI new dots bot" → "Do a"): a ChatGPT custom MCP server (name + URL, the key in
  // it). One way for now, as Muse; ChatGPT's MCP Events could push it jobs later (a Sentinel cycle).
  { name: "Dots", kind: "agent", host: "chatgpt.com", desc: "Let your OpenAI dot work with this Space's assistant \u2014 it asks for jobs and sends back the results.", cat: "Agents", png: "/icons/services/dots.png" },
  // Anthropic's Claude Duet (the owner, 2026-12-12: "the new Claude duet that needs to be added"; announced 2026-10-21): it uses the
  // connectors on the person's Claude account, and claude.ai takes a custom connector by URL — so as Dots: the URL with the key in it.
  { name: "Claude Duet", kind: "agent", host: "claude.ai", desc: "Let Claude Duet work with this Space's assistant \u2014 it asks for jobs and sends back the results.", cat: "Agents", png: "/icons/services/claude-code.png" },
  { name: "Context7", url: "https://mcp.context7.com/mcp", desc: "Up-to-date docs for code libraries.", cat: "Engineering", png: "/icons/services/context7.png" },
  { name: "GitHub", url: "https://api.githubcopilot.com/mcp/", desc: "Repositories, issues and pull requests.", cat: "Engineering", registered: true },
  { name: "Hugging Face", url: "https://huggingface.co/mcp", desc: "Models, datasets and Spaces.", cat: "Engineering" },
  { name: "Jam", url: "https://mcp.jam.dev/mcp", desc: "Bug reports with console and network logs.", cat: "Engineering", png: "/icons/services/jam.png" },
  { name: "Linear", url: "https://mcp.linear.app/mcp", desc: "Issues, projects and cycles.", cat: "Engineering" },
  { name: "Neon", url: "https://mcp.neon.tech/mcp", desc: "Postgres databases and branches.", cat: "Engineering", png: "/icons/services/neon.png" },
  { name: "Sentry", url: "https://mcp.sentry.dev/mcp", desc: "Errors, issues and releases.", cat: "Engineering" },
  { name: "Statsig", url: "https://api.statsig.com/v3/mcp", desc: "Inspect and manage feature gates, experiments, dynamic configs, and metrics.", cat: "Engineering", png: "/icons/services/statsig.png", src: "cursor" },
  { name: "Supabase", url: "https://mcp.supabase.com/mcp", desc: "Databases, tables and edge functions.", cat: "Engineering" },
  { name: "Airtable", url: "https://mcp.airtable.com/mcp", desc: "Bases, tables and records.", cat: "Productivity" },
  { name: "Atlassian", url: "https://mcp.atlassian.com/v1/mcp", desc: "Jira issues and Confluence pages.", cat: "Productivity" },
  { name: "Basecamp", url: "https://mcp.basecamp.com/mcp", desc: "Projects, to-dos and messages.", cat: "Productivity" },
  { name: "ClickUp", url: "https://mcp.clickup.com/mcp", desc: "Tasks, docs and spaces.", cat: "Productivity" },
  { name: "Jotform", url: "https://mcp.jotform.com", desc: "Create and edit forms, then read submissions.", cat: "Productivity", png: "/icons/services/jotform.png", src: "cursor" },
  { name: "monday.com", url: "https://mcp.monday.com/mcp", desc: "Boards, items and updates.", cat: "Productivity", png: "/icons/services/monday.png" },
  { name: "Slack", url: "https://mcp.slack.com/mcp", desc: "Read, search and post in your Slack channels and messages. Not open to every workspace yet: until Slack approves Witbitz's app, only its own workspace can sign in.", cat: "Productivity", registered: true },
  // Witbitz's Slack app (tools/slack/app-manifest.json), filed 2026-12-16: prov_L2cvlXqvnobDG4Ov — until the Slack Marketplace approves it, only its own workspace can sign in
  { name: "Todoist", url: "https://ai.todoist.net/mcp", desc: "Create, find, and complete tasks and projects.", cat: "Productivity", png: "/icons/services/todoist.png", src: "cursor" },
  { name: "Trello", url: "https://mcp.trello.com/v1", desc: "Boards, lists and cards: create, move and complete, with checklists and due dates.", cat: "Productivity", png: "/icons/services/trello.png", src: "cursor" },
  { name: "Zapier", url: "https://mcp.zapier.com/api/mcp/mcp", desc: "Actions across thousands of apps.", cat: "Productivity" },
  { name: "Coda", url: "https://docs.superhuman.com/apis/mcp", desc: "Search docs, read pages, and update tables.", cat: "Documents", png: "/icons/services/coda.png", src: "cursor" },
  { name: "Craft", url: "https://mcp.craft.do/my/mcp", desc: "Search, create, and update documents and daily notes.", cat: "Documents", png: "/icons/services/craft.png", src: "cursor" },
  { name: "Guru", url: "https://mcp.api.getguru.com/mcp", desc: "Search company knowledge and draft verified answers.", cat: "Documents", png: "/icons/services/guru.png", src: "cursor" },
  { name: "Mem", url: "https://mcp.mem.ai/mcp", desc: "Capture, search, and organize notes and collections.", cat: "Documents", png: "/icons/services/mem.png", src: "cursor" },
  { name: "Notion", url: "https://mcp.notion.com/mcp", desc: "Search, read and write pages.", cat: "Documents" },
  { name: "Readwise", url: "https://mcp2.readwise.io/mcp", desc: "Search highlights and Reader documents, save articles.", cat: "Documents", png: "/icons/services/readwise.png", src: "cursor" },
  { name: "Canva", url: "https://mcp.canva.com/mcp", desc: "Designs, templates and exports.", cat: "Design" },
  { name: "Excalidraw", url: "https://mcp.excalidraw.com/mcp", desc: "Hand-drawn diagrams and sketches.", cat: "Design" },
  { name: "Miro", url: "https://mcp.miro.com/", desc: "Boards, diagrams and sticky notes.", cat: "Design" },
  { name: "Webflow", url: "https://mcp.webflow.com/sse", desc: "Sites, pages and CMS items.", cat: "Design" },
  { name: "Wix", url: "https://mcp.wix.com/mcp", desc: "Sites, stores and bookings.", cat: "Design" },
  { name: "Circleback", url: "https://circleback.ai/api/mcp", desc: "Search meetings, transcripts, action items, and emails.", cat: "Meetings", png: "/icons/services/circleback.png", src: "cursor" },
  { name: "Fathom", url: "https://api.fathom.ai/mcp", desc: "Search meetings and pull transcripts and summaries.", cat: "Meetings", png: "/icons/services/fathom.png", src: "cursor" },
  { name: "Fireflies", url: "https://api.fireflies.ai/mcp", desc: "Search meeting transcripts, summaries, and action items.", cat: "Meetings", png: "/icons/services/fireflies.png", src: "cursor" },
  { name: "Granola", url: "https://mcp.granola.ai/mcp", desc: "Your meeting notes and transcripts.", cat: "Meetings", png: "/icons/services/granola.png" },
  { name: "Otter.ai", url: "https://mcp.otter.ai/mcp", desc: "Search meeting history and pull full transcripts.", cat: "Meetings", png: "/icons/services/otter.png", src: "cursor" },
  { name: "Plaud", url: "https://mcp.plaud.ai/mcp", desc: "Your Plaud recordings: transcripts with speakers, summaries and action items.", cat: "Meetings", png: "/icons/services/plaud.png", src: "cursor" },
  { name: "Read AI", url: "https://api.read.ai/mcp", desc: "Meeting summaries and transcripts.", cat: "Meetings", png: "/icons/services/readai.png" },
  { name: "Calendly", url: "https://mcp.calendly.com/", desc: "Check availability and book, cancel, or reschedule.", cat: "Scheduling", png: "/icons/services/calendly.png", src: "cursor" },
  { name: "Amplemarket", url: "https://mcp.amplemarket.com/mcp", desc: "Search people and companies, enrich leads, run sequences.", cat: "Sales", png: "/icons/services/amplemarket.png", src: "cursor" },
  { name: "Attio", url: "https://mcp.attio.com/mcp", desc: "Search and update CRM records, lists, notes, and tasks.", cat: "Sales", png: "/icons/services/attio.png", src: "cursor" },
  { name: "Clay", url: "https://api.clay.com/v3/mcp", desc: "Enrich people and companies, run AI research agents.", cat: "Sales", png: "/icons/services/clay.png", src: "cursor" },
  { name: "Gong", url: "https://mcp.gong.io/mcp", desc: "Pull account summaries, deal insights, and call briefs.", cat: "Sales", png: "/icons/services/gong.png", src: "cursor" },
  { name: "HubSpot", url: "https://mcp.hubspot.com/", desc: "Contacts, companies, deals and tickets in your CRM.", cat: "Sales", registered: true },
  { name: "Hunter", url: "https://mcp.hunter.io/mcp", desc: "Find and verify emails, discover companies, and save leads.", cat: "Sales", png: "/icons/services/hunter.png", src: "cursor" },
  { name: "Juicebox", url: "https://mcp.juicebox.ai/v1", desc: "Query recruiting analytics, shortlists, and sourcing agents.", cat: "Sales", png: "/icons/services/juicebox.png", src: "cursor" },
  { name: "Outreach", url: "https://api.outreach.io/mcp", desc: "Search sequences, prospects, and Kaia meetings.", cat: "Sales", png: "/icons/services/outreach.png", src: "cursor" },
  { name: "beehiiv", url: "https://mcp.beehiiv.com/mcp", desc: "Your newsletter: posts, subscribers, segments and performance.", cat: "Marketing", png: "/icons/services/beehiiv.png", src: "cursor" },
  { name: "Customer.io", url: "https://mcp.customer.io/mcp", desc: "Build campaigns, manage segments, and query people.", cat: "Marketing", png: "/icons/services/customer-io.png", src: "cursor" },
  { name: "Klaviyo", url: "https://mcp.klaviyo.com/mcp", desc: "Manage profiles, segments, campaigns, and flows.", cat: "Marketing", png: "/icons/services/klaviyo.png", src: "cursor" },
  { name: "MailerLite", url: "https://mcp.mailerlite.com/mcp", desc: "Manage subscribers, groups, campaigns, and automations.", cat: "Marketing", png: "/icons/services/mailerlite.png", src: "cursor" },
  { name: "Meltwater", url: "https://api.meltwater.com/v2/mcp", desc: "Search media and social mentions and pull analytics.", cat: "Marketing", png: "/icons/services/meltwater.png", src: "cursor" },
  { name: "Profound", url: "https://mcp.tryprofound.com/mcp", desc: "Track AI visibility, sentiment, and citations.", cat: "Marketing", png: "/icons/services/profound.png", src: "cursor" },
  { name: "Plain", url: "https://mcp.plain.com/mcp", desc: "Support threads, customers and help articles.", cat: "Customer support", png: "/icons/services/plain.png" },
  { name: "Amplitude", url: "https://mcp.amplitude.com/mcp", desc: "Product analytics and charts.", cat: "Data analytics", png: "/icons/services/amplitude.png" },
  { name: "PostHog", url: "https://mcp.posthog.com/mcp", desc: "Product analytics and SQL, feature flags, experiments, errors and replays.", cat: "Data analytics", png: "/icons/services/posthog-mcp.png", src: "cursor" },
  { name: "Similarweb", url: "https://mcp.similarweb.com", desc: "Analyze website traffic, audiences, and competitors.", cat: "Data analytics", png: "/icons/services/similarweb.png", src: "cursor" },
  { name: "Ashby", url: "https://mcp.ashbyhq.com/mcp/v1", desc: "Search candidates, prep interviews, and manage pipeline tasks.", cat: "Hiring", png: "/icons/services/ashby.png", src: "cursor" },
  { name: "Greenhouse", url: "https://mcp.us.greenhouse.io/mcp", desc: "Search candidates, jobs, and applications, and review scorecards in Greenhouse Recruiting.", cat: "Hiring", png: "/icons/services/greenhouse.png", src: "cursor" },
  { name: "Workable", url: "https://mcp.workable.com/mcp", desc: "Search candidates, move pipelines, and manage HR records.", cat: "Hiring", png: "/icons/services/workable.png", src: "cursor" },
  { name: "Brex", url: "https://api.brex.com/mcp", desc: "Query expenses, receipts, bills, cards, and travel.", cat: "Finance", png: "/icons/services/brex.png", src: "cursor" },
  { name: "Daloopa", url: "https://mcp.daloopa.com/server/mcp", desc: "Pull source-linked fundamentals, KPIs, filings, and prices.", cat: "Finance", png: "/icons/services/daloopa.png", src: "cursor" },
  { name: "Interactive Brokers", url: "https://api.ibkr.com/v1/api/mcp-public", desc: "Review positions, balances, P&L, and draft trade instructions.", cat: "Finance", png: "/icons/services/interactive-brokers.png", src: "cursor" },
  { name: "PayPal", url: "https://mcp.paypal.com/mcp", desc: "Orders, invoices and payments.", cat: "Finance" },
  { name: "Robinhood", url: "https://agent.robinhood.com/mcp/trading", desc: "View portfolios, positions, orders, watchlists, and market data, and trade in a Robinhood Agentic account.", cat: "Finance", png: "/icons/services/robinhood.png", src: "cursor" },
  { name: "S&P Global", url: "https://kfinance.kensho.com/integrations/mcp", desc: "Query S&P Capital IQ financials, prices, and transcripts.", cat: "Finance", png: "/icons/services/sp-global.png", src: "cursor" },
  { name: "Stripe", url: "https://mcp.stripe.com/", desc: "Payments, customers and invoices.", cat: "Finance" },
  { name: "Ahrefs", url: "https://api.ahrefs.com/mcp/mcp", desc: "Research keywords, backlinks, rankings, and site health.", cat: "Research", png: "/icons/services/ahrefs.png", src: "cursor" },
  { name: "Cloudflare Docs", url: "https://docs.mcp.cloudflare.com/mcp", desc: "Cloudflare\u2019s developer documentation.", cat: "Research" },
  { name: "Exa", url: "https://mcp.exa.ai/mcp", desc: "Web search and page contents.", cat: "Research", png: "/icons/services/exa.png" },
  { name: "TinyFish", url: "https://agent.tinyfish.ai/mcp", desc: "Web automations, search and clean page content in remote browsers.", cat: "Research", png: "/icons/services/tinyfish.png", src: "cursor" },
  // FROM GROK BOT'S PLUGIN MARKETPLACE (github.com/xai-org/plugin-marketplace, read 2026-11-16; the owner: "look at grokbot opensource
  // connections - update our connections and add missing ones"): each address passed tools/conn-catalog/probe.mjs's sign-in steps
  // that day (GoDaddy answers without one — domain suggestions and availability only). Descriptions are ours; no logos copied.
  // Left out: the 13 that register no outside app (HubSpot, Zoom, Google's, X, DocuSign, Shopify…), the 22 that refuse Witbitz's
  // registration (Figma, Vercel, Netlify, Railway, Intercom, Square…), Stable (its tools need the person's own API key), TikTok Ads
  // (no sign-in method), and every address behind Cursor's or Grok's own gateway. Navan was removed: it now refuses registration.
  { name: "Axiom", url: "https://mcp.axiom.co/mcp", desc: "Logs and metrics: queries, dashboards and monitors.", cat: "Engineering", png: "/icons/services/axiom.png" },
  { name: "Clerk", url: "https://mcp.clerk.com/mcp", desc: "Your app's users, organizations and sign-in.", cat: "Engineering" },
  { name: "Cloudflare", url: "https://mcp.cloudflare.com/mcp", desc: "Workers, DNS and your Cloudflare account.", cat: "Engineering" },
  { name: "Expo", url: "https://mcp.expo.dev/mcp", desc: "Build, test and ship iOS and Android apps.", cat: "Engineering" },
  { name: "GoDaddy", url: "https://api.godaddy.com/v1/domains/mcp", desc: "Domain name ideas and whether a name is free.", cat: "Engineering" },
  { name: "Pi Security", url: "https://mcp.pi.security/mcp", desc: "Security findings, posture and how to fix them.", cat: "Engineering", png: "/icons/services/pi-security.png" },
  { name: "RingCentral Team Messaging", url: "https://mcp.labs.ringcentral.com/ringex/v1.1.0/team-chat", desc: "Team chats and messages in RingCentral.", cat: "Productivity", png: "/icons/services/ringcentral-team-messaging.png" },
  { name: "Framer", url: "https://mcp.framer.com/mcp", desc: "Pages and content of a Framer website.", cat: "Design" },
  { name: "HTML/CSS to Image", url: "https://mcp.hcti.io", desc: "Turn HTML or a web page into an image or a PDF.", cat: "Design", png: "/icons/services/html-css-to-image.png" },
  { name: "VideoGen", url: "https://mcp.videogen.io/mcp", desc: "Make a video from text, images or a script.", cat: "Design", png: "/icons/services/videogen.png" },
  { name: "Cal.com", url: "https://mcp.cal.com/mcp", desc: "Availability, bookings and event types.", cat: "Scheduling" },
  // GOOGLE CALENDAR (2026-11-23, docs/google-calendar-verification.md): Google's own Calendar MCP server takes no self-registered
  // app — Witbitz files its own client (project witbitz-spaces-calendar, scope calendar.events alone) with the Sentinel, and the
  // sign-in comes back through the broker's callback (connections.js mcpRedirectFor). Until Google verifies the client, only its
  // test users can sign in.
  // ⛔ OUT OF THE CATALOG until Google makes the Calendar MCP server generally available (2026-11-23): it answers only projects in
  // the Workspace Developer Preview Program, which takes only Workspace-domain accounts, and its terms keep preview features out of
  // public apps. Everything else is in place (the filed client, st51, the broker's callback) — put this line back then:
  // { name: "Google Calendar", url: "https://calendarmcp.googleapis.com/mcp/v1", desc: "Read your events and, when you approve, add or change them.", cat: "Scheduling", registered: true },
  // GOOGLE CALENDAR ON GOOGLE'S REGULAR CALENDAR API (2026-11-23; owner: "it did not sync automatically" → this): kind 'oauth' = the
  // Sentinel's own Google sign-in (custody.mjs oauthStart: offline access, a refresh token it renews itself) with Witbitz's app filed
  // under `tenant` as `provider`; the connection reaches `host`. Reads run without asking, a change is a card (connSpaces readsAutoFor).
  { name: "Microsoft 365", kind: "oauth", tenant: "t_815e94f68944437592310c0b80861cd9", provider: MS365_PROVIDER, host: "graph.microsoft.com", reads: "auto", scopeMark: "Mail.ReadWrite", desc: "Outlook mail and calendar, and your OneDrive files by name and link \u2014 reads at once, sends and changes when you approve.", cat: "Productivity", png: "/icons/services/microsoft-365.svg" },
  // Graph through the Sentinel (the owner, 2026-12-16: Microsoft's own MCP servers need a Copilot licence per user)
  // THE SAME MICROSOFT SIGN-IN, OFFERED UNDER SEVERAL NAMES (the owner, 2026-12-18: Grok Bot lists "Outlook" and "Outlook Calendar"; "also add teams and onedrive the same way"):
  // each row is its own connection, identified by its name (oauthRowConnected below); each only names what the person came for.
  // ⚑ SAY ONLY WHAT THE CONNECTION DOES (sync sweep 2026-12-19): OneDrive and SharePoint give names and links, not a file's contents (Graph
  //   answers a download with a redirect to a *.sharepoint.com host the Sentinel does not follow — agent/connectionTools.mjs API_GUIDES).
  // TEAMS AND SHAREPOINT (2026-12-20): the work-account sign-in above. `scopeMark` is a scope a connection of the row carries — the
  //   Sentinel's listing names each connection's scopes (custody.mjs publicView), and both Microsoft sign-ins are on graph.microsoft.com,
  //   so it tells them apart: a connection made under the OLD Teams row (Microsoft 365's sign-in, before 2026-12-19) is a Microsoft 365
  //   one — listed by its name with Microsoft 365's line, Reconnect opening Microsoft 365's sign-in (oauthRowOf, connRows.js infoFor).
  { name: "Outlook", kind: "oauth", tenant: "t_815e94f68944437592310c0b80861cd9", provider: MS365_PROVIDER, host: "graph.microsoft.com", reads: "auto", scopeMark: "Mail.ReadWrite", desc: "Read your Outlook mail and, when you approve, send or draft. One Microsoft sign-in covers Outlook, its calendar and OneDrive.", cat: "Productivity", png: "/icons/services/microsoft-365.svg" },
  { name: "Outlook Calendar", kind: "oauth", tenant: "t_815e94f68944437592310c0b80861cd9", provider: MS365_PROVIDER, host: "graph.microsoft.com", reads: "auto", scopeMark: "Calendars.ReadWrite", desc: "Read your Outlook events and, when you approve, add or change them. One Microsoft sign-in covers Outlook mail and OneDrive too.", cat: "Productivity", png: "/icons/services/microsoft-365.svg" },
  { name: "OneDrive", kind: "oauth", tenant: "t_815e94f68944437592310c0b80861cd9", provider: MS365_PROVIDER, host: "graph.microsoft.com", reads: "auto", scopeMark: "Files.ReadWrite", desc: "Find your OneDrive files and their links and, when you approve, save small text files. The assistant cannot open a file's contents yet. One Microsoft sign-in covers Outlook too.", cat: "Productivity", png: "/icons/services/microsoft-365.svg" },
  { name: "Teams", kind: "oauth", tenant: "t_815e94f68944437592310c0b80861cd9", provider: MS365_WORK_PROVIDER, host: "graph.microsoft.com", reads: "auto", scopeMark: "Chat.ReadWrite", desc: "Read your Teams chats and channels and, when you approve, reply or post. Work or school accounts; your IT admin may need to approve Witbitz once.", cat: "Productivity", png: "/icons/services/microsoft-365.svg" },
  { name: "SharePoint", kind: "oauth", tenant: "t_815e94f68944437592310c0b80861cd9", provider: MS365_WORK_PROVIDER, host: "graph.microsoft.com", reads: "auto", scopeMark: "Sites.Read.All", desc: "Find sites, document libraries, lists and pages, with links. Work or school accounts; your IT admin may need to approve Witbitz once. The assistant cannot open a file's contents yet.", cat: "Productivity", png: "/icons/services/microsoft-365.svg" },
  { name: "Google Calendar", kind: "oauth", tenant: "t_815e94f68944437592310c0b80861cd9", provider: GCAL_PROVIDER, host: "www.googleapis.com", reads: "auto", desc: "Read your events and, when you approve, add or change them.", cat: "Scheduling" },
  ...GOOGLE_WORKSPACE_ROWS.filter((r) => r.provider),
  // Google Docs / Sheets / Slides: each only once its app is filed (above)
  { name: "Helena", url: "https://agent.enrichlabs.ai/api/mcp", desc: "An AI marketer for SEO, ads, social and email campaigns.", cat: "Marketing", png: "/icons/services/helena.png" },
  { name: "Omneky", url: "https://mcp.omneky.com/mcp", desc: "Ad campaigns, their results and new creatives.", cat: "Marketing", png: "/icons/services/omneky.png" },
  { name: "Quo", url: "https://mcp.quo.com/mcp", desc: "Business texts, calls and contacts.", cat: "Customer support", png: "/icons/services/quo.png" },
  { name: "RingCentral Phone", url: "https://mcp.labs.ringcentral.com/ringex/phone", desc: "Calls, voicemail and texts in RingCentral.", cat: "Customer support", png: "/icons/services/ringcentral-phone.png" },
  { name: "Finary", url: "https://public-api.finary.com/mcp", desc: "Your investments, accounts and net worth.", cat: "Finance", png: "/icons/services/finary.png" },
  { name: "Gusto", url: "https://mcp.api.gusto.com/", desc: "Payroll, employees and benefits.", cat: "Finance" },
  { name: "Firecrawl", url: "https://mcp.firecrawl.dev/v2/mcp-oauth", desc: "Scrape, crawl and search websites as clean text.", cat: "Research", png: "/icons/services/firecrawl.png" },
  { name: "Octen", url: "https://mcp.octen.ai/mcp", desc: "Web and news search, and page extraction.", cat: "Research", png: "/icons/services/octen.png" },
  { name: "Tavily", url: "https://mcp.tavily.com/mcp", desc: "Web search, page extraction and research.", cat: "Research", png: "/icons/services/tavily.png" },
  // SINCE STANDING SENTINEL st33 (2026-11-16): Netlify (its client id is a 447-character token — the Sentinel took 400 at most) and
  // the services that refuse a web app's self-registration but take the app as its OWN client (client ID metadata documents —
  // /mcp-client.json). Vercel signed in end to end on the owner's phone; Railway, Typeform and Upwork showed their consent page.
  { name: "Netlify", url: "https://mcp.netlify.com/mcp", desc: "Sites, deploys and build logs.", cat: "Engineering" },
  { name: "Railway", url: "https://mcp.railway.com", desc: "Services, deployments and logs.", cat: "Engineering" },
  { name: "Vercel", url: "https://mcp.vercel.com", desc: "Deployments, build logs and domains.", cat: "Engineering" },
  { name: "Typeform", url: "https://api.typeform.com/mcp", desc: "Forms and their responses.", cat: "Productivity" },
  { name: "Upwork", url: "https://mcp.upwork.com/mcp", desc: "Jobs, proposals and contracts.", cat: "Hiring" },
  // FROM THE MONTHLY CHECK (2026-11-16, owner: "yes"): eight that newly pass the sign-in steps, from Cursor's plugins and Grok Bot's
  // marketplace; their marks found by the same check (tools/conn-catalog/icons.mjs). Descriptions are ours.
  { name: "Mixpanel", url: "https://mcp.mixpanel.com/mcp", desc: "Events, funnels, retention and dashboards.", cat: "Data analytics" },
  { name: "Metricool", url: "https://ai.metricool.com/mcp", desc: "Plan and publish social posts, and their results.", cat: "Marketing", png: "/icons/services/metricool.png" },
  { name: "Squarespace", url: "https://mcp.squarespace.com/mcp", desc: "Business name ideas and domains: availability and price.", cat: "Design" },
  { name: "Runta", url: "https://mcp.runta.com/mcp", desc: "Run lasting agent runtimes: ports, checkpoints and images.", cat: "Engineering", png: "/icons/services/runta.png" },
  { name: "OnePay", url: "https://mcp.onepay.com", desc: "Balances and spending across your OnePay accounts.", cat: "Finance", png: "/icons/services/onepay.png" },
  { name: "Questrade", url: "https://mcp.questrade.com/v1/brokerage/mcp", desc: "Your portfolio and live market data.", cat: "Finance", png: "/icons/services/questrade.png" },
  { name: "Engine", url: "https://mcp.engine.com/mcp", desc: "Find and book hotels, change or cancel stays.", cat: "Travel", png: "/icons/services/engine.png" },
  { name: "Eight Sleep", url: "https://public-api.8slp.net/mcp", desc: "Your sleep scores and your Pod's temperature.", cat: "Health" },
  { name: "AgentMail", url: "https://mcp.agentmail.to/mcp", desc: "Email inboxes for your assistant.", cat: "Email", png: "/icons/services/agentmail.png" },
  // FROM THE MONTHLY CHECK (2026-12-02 report, added 2026-12-13, owner: "Yes"): eighteen that pass the sign-in steps, from Cursor's plugins
  // (src 'cursor': the logo from its plugin, MIT — icons/services/NOTICE) and Grok Bot's marketplace (Tableau). Descriptions are ours.
  // Webull was taken out the same day: it now refuses to register Witbitz as an app (400, every try). TikTok for Business and Navan,
  // left out on 2026-11-16, now pass.
  { name: "Campfire", url: "https://api.meetcampfire.com/mcp", desc: "Financial statements, ledgers, receivables and the monthly close.", cat: "Finance", png: "/icons/services/campfire.png", src: "cursor" },
  { name: "Close", url: "https://mcp.close.com/mcp", desc: "Leads, contacts, deals and tasks in your Close CRM.", cat: "Sales", png: "/icons/services/close.png", src: "cursor" },
  { name: "CreateOS", url: "https://api-createos.nodeops.network/mcp", desc: "Deploy projects and manage environments, domains and logs.", cat: "Engineering", png: "/icons/services/createos.png", src: "cursor" },
  { name: "Expensify", url: "https://www.expensify.com/mcp", desc: "Your expenses, reports, receipts and invoices.", cat: "Finance" },
  { name: "FactSet", url: "https://mcp.factset.com/content/v1", desc: "Company fundamentals, prices, estimates and ownership.", cat: "Finance", png: "/icons/services/factset.png", src: "cursor" },
  { name: "Fiscal.ai", url: "https://api.fiscal.ai/mcp", desc: "Company financials, filings, ratios and KPIs, with sources.", cat: "Finance", png: "/icons/services/fiscal-ai.png", src: "cursor" },
  { name: "folk", url: "https://mcp.folk.app/mcp", desc: "People, companies and deals in your folk CRM.", cat: "Sales", png: "/icons/services/folk.png", src: "cursor" },
  { name: "FreshBooks", url: "https://mcp.freshbooks.com/v1", desc: "Invoices, clients, expenses and time tracking.", cat: "Finance", png: "/icons/services/freshbooks.png", src: "cursor" },
  { name: "Hospitable", url: "https://mcp.hospitable.com/mcp", desc: "Your rental properties, reservations and guest messages.", cat: "Travel", png: "/icons/services/hospitable.png", src: "cursor" },
  { name: "HQ", url: "https://hq-mcp.getindigo.ai/mcp", desc: "Your company's knowledge, projects and policies.", cat: "Documents", png: "/icons/services/hq.png", src: "cursor" },
  { name: "Item", url: "https://mcp.item.app/mcp", desc: "Contacts, companies, lists and tasks in your Item CRM.", cat: "Sales", png: "/icons/services/item.png", src: "cursor" },
  { name: "lemlist", url: "https://app.lemlist.com/mcp", desc: "Outreach campaigns, leads and replies.", cat: "Sales", png: "/icons/services/lemlist.png", src: "cursor" },
  { name: "LMTY", url: "https://mcp.lmty.dev/mcp", desc: "What your competitors change, with the evidence.", cat: "Marketing", png: "/icons/services/lmty.png", src: "cursor" },
  { name: "Navan", url: "https://mcp.navan.com/mcp", desc: "Your company's expenses, travel bookings and cards.", cat: "Travel", png: "/icons/services/navan.png", src: "cursor" },
  { name: "Ploid", url: "https://api.ploid.com/mcp", desc: "Find people and build lists of decision-makers.", cat: "Sales", png: "/icons/services/ploid.png", src: "cursor" },
  { name: "Rillet", url: "https://api.rillet.com/mcp", desc: "Financial reports, invoices, bills and vendors.", cat: "Finance", png: "/icons/services/rillet.png", src: "cursor" },
  { name: "TikTok for Business", url: "https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer", desc: "Your TikTok ad campaigns, audiences and reports.", cat: "Marketing", png: "/icons/services/tiktok-for-business.png", src: "cursor" },
  { name: "Tableau", url: "https://mcp.tableau.com", desc: "Explore Tableau content and build workbooks.", cat: "Data analytics" },
  // TRIED ONE BY ONE ON 2026-12-20 (the owner: "What are the most popular connectors that we do not support yet" → "Do the never tried"):
  // each address below passed the Sentinel's sign-in steps that day (discover → register → consent address; Coinbase and Any.do by the
  // app's own client document, /mcp-client.json; Wolfram answers without a sign-in). Descriptions are ours; the marks are Simple Icons, the plugin's own logo
  // (Canny, Any.do — src 'cursor', see icons/services/NOTICE) or the service's own site icon (Ramp, Mercury).
  // REFUSED that day, by their own words: Figma and Dropbox ("only pre-registered MCP trusted partners"), Raindrop (pre-registered
  // clients only), QuickBooks (access denied), and — our return address is not on their list — Intercom, Square, Semrush, Gamma, Brevo,
  // PitchBook, Taskade; Strava and Buffer refuse the registration without saying why. Left out: Plaid (it passed, but its address is
  // the older SSE transport and serves Plaid's developer dashboard, not a person's bank accounts).
  { name: "GitLab", url: "https://gitlab.com/api/v4/mcp", desc: "Projects, issues, merge requests and pipelines on GitLab.com.", cat: "Engineering" },
  { name: "Datadog", url: "https://mcp.datadoghq.com/api/unstable/mcp-server/mcp", desc: "Logs, metrics, monitors and incidents (Datadog's US1 site).", cat: "Engineering" },
  { name: "WordPress.com", url: "https://public-api.wordpress.com/wpcom/v2/mcp/v1", desc: "Your WordPress.com sites, posts and pages.", cat: "Design" },
  { name: "Canny", url: "https://api.canny.io/api/mcp/v1", desc: "Feature requests, ideas and changelog entries.", cat: "Customer support", png: "/icons/services/canny.png", src: "cursor" },
  { name: "Any.do", url: "https://mcp.any.do/mcp", desc: "Tasks, lists, boards and reminders.", cat: "Productivity", png: "/icons/services/any-do.png", src: "cursor" },
  { name: "Egnyte", url: "https://mcp-server.egnyte.com/mcp", desc: "Your company's files and folders.", cat: "Documents" },
  { name: "Mailchimp", url: "https://mcp.mailchimp.com/mcp", desc: "Audiences, campaigns and their reports.", cat: "Marketing" },
  { name: "Ramp", url: "https://mcp.ramp.com/mcp", desc: "Your company's cards, expenses, bills and vendors.", cat: "Finance", png: "/icons/services/ramp.png" },
  { name: "Mercury", url: "https://mcp.mercury.com/mcp", desc: "Your business bank accounts and transactions.", cat: "Finance", png: "/icons/services/mercury.png" },
  { name: "Coinbase", url: "https://agents.coinbase.com/mcp", desc: "Balances, quotes and trades in your Coinbase account.", cat: "Finance" },
  { name: "Wolfram", url: "https://agenttools.wolfram.com/mcp", desc: "Computed answers from Wolfram|Alpha and the Wolfram Language.", cat: "Research" },
  // MUSE'S CONNECTORS WE LACKED, TRIED 2026-12-20 (the owner: "What are the most popular muse ai connectors that we don't support" →
  // "Check the new candidates" → "Ok"): each address below registered itself and its consent address reached the vendor's own sign-in
  // that day. Hootsuite runs one server per product (Perch: planning and publishing; Nest: the social inbox; Lumen: listening, its
  // sign-in through Talkwalker); Parliament (employee advocacy) passed too and is left out. NOT a sign-in we can make: Adobe's creative
  // connector (adobe-creativity.adobe.io refuses the registration, 400) and Target; Xero (mcp.xero.com reads /mcp-client.json and
  // refuses our return address; api.xero.com/mcp/v1 needs an app registered at developer.xero.com); QuickBooks (access denied at its
  // edge); Zendesk (no server released yet). Workfront is Adobe's enterprise work-management product, not Creative Cloud. Marks: Simple Icons (Hootsuite, all three), Adobe's site
  // icon (Workfront).
  { name: "Hootsuite", url: "https://mcp.hootsuite.com/perch", desc: "Plan, draft and schedule social posts, and see how they did.", cat: "Marketing" },
  { name: "Hootsuite Inbox", url: "https://mcp.hootsuite.com/nest", desc: "Your social inbox: assign, answer and resolve conversations.", cat: "Customer support" },
  { name: "Hootsuite Listening", url: "https://mcp.hootsuite.com/lumen", desc: "Mentions, sentiment, influencers and competitors.", cat: "Marketing" },
  { name: "Adobe Workfront", url: "https://mcp.workfront.adobe.com/mcp/v1/workfront", desc: "Projects, tasks and approvals in Workfront.", cat: "Productivity", png: "/icons/services/adobe-workfront.png" },
  // ISRAELI LAW, LOOKED AT AND NOT LISTED (the owner, 2026-12-20: "is there a legal connector for AI in Israel"): Legalix
  // (mcp.legalix.ai/mcp — legal AI for lawyers; it registered Witbitz and its consent address opened its own sign-in) was listed and
  // taken out the same day — the owner: "not suitable". Ansvar's Israeli-law server is gone (israel-law-mcp.vercel.app and
  // mcp.ansvar.eu/law-il do not answer; its npm package and repository too); Ansvar's gateway (gateway.ansvar.eu/mcp) registers us
  // but is EU-led and names no Israeli corpus. NEVO HAS ITS OWN SERVER (the owner's find, a Legal Mind guide for Claude):
  // https://stream.nevo.co.il/mcp/nevo, sign-in at account.nevo.co.il — which offers no registration and refuses an unknown client id
  // (tried with /mcp-client.json: 400 "The specified 'client_id' is invalid"), so Witbitz needs a client Nevo registers for it, filed
  // as a tenant mcp provider (as HubSpot's). For Nevo subscribers. Takdin and Psakdin: no connector found.
  // GMAIL BY FORWARDING (the owner, 2026-11-21: Nylas's verified Google app — the only way to read Gmail without Google's yearly
  // assessment — was "too expensive" → "lets do this forward connector to gmail"). Not a sign-in: Gmail forwards what the person
  // chooses to the Space's own address (Witbitz Mail, mailShare.js — received and sealed in the Sentinel). kind 'mail': no MCP address;
  // connectionsSheet.js opens the Space's Mail card with Gmail's steps. (Reading through Nylas is built and kept: nylas.mjs.)
  // WITBITZ MAIL AS A CONNECTOR (the owner, 2026-12-27: "We should have a general … and then it should act as a connector to each space
  // (tools)" → "why cant we emulate gmail style connector" → "why do we need a mail space?"): ONE mailbox per account, received and kept
  // sealed in the Sentinel (sentinel/mailbox.mjs), reached by any Space it is added to with Gmail's tools. kind 'mailbox': no sign-in —
  // connectionsSheet.js turns it on (connections.js attachMailbox). The Gmail row is the same mailbox, found under Gmail's name.
  { name: "Witbitz Mail", kind: "mailbox", host: "mail.witbitz.chat", desc: "Your own mail address: forward what you choose from Gmail, Outlook or Proton, and any Space you add it to can search and read it.", cat: "Email" },
  { name: "Gmail", kind: "mailbox", host: "mail.google.com", desc: "Forward the mail you choose to your Witbitz Mail address \u2014 any Space you add it to can search and read it.", cat: "Email" }
];

// spaces/public/sdk/4.31.0/cbor.js
var MAX_LEN = 1 << 22;
function decode(bytes) {
  const b = toBytes(bytes);
  const [value, off] = readItem(b, 0);
  if (value === BREAK) throw new Error("cbor: stray break byte");
  if (off !== b.length) throw new Error(`cbor: ${b.length - off} trailing bytes`);
  return value;
}
function toBytes(x) {
  if (x instanceof Uint8Array) return x;
  if (x instanceof ArrayBuffer) return new Uint8Array(x);
  if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
  throw new Error("cbor: expected bytes");
}
function need(b, off, n) {
  if (n < 0 || off + n > b.length) throw new Error("cbor: truncated");
  return off + n;
}
function readHead(b, off) {
  need(b, off, 1);
  const ib = b[off];
  const major = ib >> 5;
  const ai = ib & 31;
  if (ai < 24) return [major, ai, off + 1];
  if (ai === 24) {
    need(b, off + 1, 1);
    return [major, b[off + 1], off + 2];
  }
  if (ai === 25) {
    need(b, off + 1, 2);
    return [major, b[off + 1] << 8 | b[off + 2], off + 3];
  }
  if (ai === 26) {
    need(b, off + 1, 4);
    const v2 = (b[off + 1] << 24 | b[off + 2] << 16 | b[off + 3] << 8 | b[off + 4]) >>> 0;
    return [major, v2, off + 5];
  }
  if (ai === 27) {
    need(b, off + 1, 8);
    let v2 = 0;
    for (let i = 1; i <= 8; i++) v2 = v2 * 256 + b[off + i];
    if (!Number.isSafeInteger(v2)) throw new Error("cbor: 64-bit value exceeds safe integer range");
    return [major, v2, off + 9];
  }
  if (ai === 31) throw new Error("cbor: indefinite length handled by the caller");
  throw new Error(`cbor: reserved additional information ${ai}`);
}
var BREAK = /* @__PURE__ */ Symbol("cbor-break");
function readChunked(b, off, major, depth) {
  const parts = [];
  let total = 0;
  let p = off;
  for (; ; ) {
    need(b, p, 1);
    const head2 = b[p];
    if (head2 === 255) {
      p += 1;
      break;
    }
    if (head2 >> 5 !== major || (head2 & 31) === 31) {
      throw new Error("cbor: indefinite-length string contains a chunk of the wrong kind");
    }
    const [chunk, next] = readItem(b, p, depth + 1);
    p = next;
    const bytes = major === 2 ? chunk : new TextEncoder().encode(chunk);
    total += bytes.length;
    if (total > MAX_LEN) throw new Error("cbor: indefinite-length string too large");
    parts.push(bytes);
  }
  const out = concat(...parts);
  return [major === 2 ? out : new TextDecoder("utf-8", { fatal: true }).decode(out), p];
}
function readItem(b, off, depth = 0) {
  if (depth > 16) throw new Error("cbor: nesting too deep");
  need(b, off, 1);
  const ib = b[off];
  const major0 = ib >> 5;
  if ((ib & 31) === 31) {
    if (major0 === 7) return [BREAK, off + 1];
    if (major0 === 2 || major0 === 3) return readChunked(b, off + 1, major0, depth);
    if (major0 === 4 || major0 === 5) {
      const isMap = major0 === 5;
      const arr = [];
      const map = /* @__PURE__ */ new Map();
      let p2 = off + 1;
      let n = 0;
      for (; ; ) {
        const [k, n1] = readItem(b, p2, depth + 1);
        p2 = n1;
        if (k === BREAK) break;
        if (++n > MAX_LEN) throw new Error("cbor: indefinite-length collection too large");
        if (!isMap) {
          arr.push(k);
          continue;
        }
        const [v2, n2] = readItem(b, p2, depth + 1);
        p2 = n2;
        if (v2 === BREAK) throw new Error("cbor: indefinite-length map ended between a key and its value");
        if (map.has(k)) throw new Error("cbor: duplicate map key");
        map.set(k, v2);
      }
      return [isMap ? map : arr, p2];
    }
    throw new Error(`cbor: indefinite length is not valid for major type ${major0}`);
  }
  const [major, value, p] = readHead(b, off);
  switch (major) {
    case 0:
      return [value, p];
    case 1:
      return [-1 - value, p];
    case 2: {
      if (value > MAX_LEN) throw new Error("cbor: byte string too large");
      const end = need(b, p, value);
      return [b.slice(p, end), end];
    }
    case 3: {
      if (value > MAX_LEN) throw new Error("cbor: text string too large");
      const end = need(b, p, value);
      return [new TextDecoder("utf-8", { fatal: true }).decode(b.subarray(p, end)), end];
    }
    case 4: {
      if (value > MAX_LEN) throw new Error("cbor: array too long");
      const out = [];
      let q2 = p;
      for (let i = 0; i < value; i++) {
        const [v2, n] = readItem(b, q2, depth + 1);
        if (v2 === BREAK) throw new Error("cbor: break inside a definite-length array");
        out.push(v2);
        q2 = n;
      }
      return [out, q2];
    }
    case 5: {
      if (value > MAX_LEN) throw new Error("cbor: map too large");
      const out = /* @__PURE__ */ new Map();
      let q2 = p;
      for (let i = 0; i < value; i++) {
        const [k, n1] = readItem(b, q2, depth + 1);
        const [v2, n2] = readItem(b, n1, depth + 1);
        if (k === BREAK || v2 === BREAK) throw new Error("cbor: break inside a definite-length map");
        if (out.has(k)) throw new Error("cbor: duplicate map key");
        out.set(k, v2);
        q2 = n2;
      }
      return [out, q2];
    }
    case 6: {
      const [v2, n] = readItem(b, p, depth + 1);
      return [v2, n];
    }
    case 7:
      if (value === 20) return [false, p];
      if (value === 21) return [true, p];
      if (value === 22) return [null, p];
      if (value === 23) return [void 0, p];
      throw new Error(`cbor: unsupported simple/float value ${value}`);
    default:
      throw new Error("cbor: unreachable");
  }
}
function head(major, value) {
  if (value < 24) return Uint8Array.of(major << 5 | value);
  if (value < 256) return Uint8Array.of(major << 5 | 24, value);
  if (value < 65536) return Uint8Array.of(major << 5 | 25, value >> 8, value & 255);
  if (value < 4294967296) {
    return Uint8Array.of(major << 5 | 26, value >>> 24 & 255, value >>> 16 & 255, value >>> 8 & 255, value & 255);
  }
  throw new Error("cbor: length too large to encode");
}
function encodeBytes(u8) {
  const b = toBytes(u8);
  return concat(head(2, b.length), b);
}
function encodeText(s) {
  const b = new TextEncoder().encode(String(s));
  return concat(head(3, b.length), b);
}
function encodeArray(items) {
  return concat(head(4, items.length), ...items);
}
function concat(...parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

// spaces/public/sdk/4.31.0/x509.js
var TAG = { INT: 2, BITSTRING: 3, OID: 6, SEQ: 48, UTCTIME: 23, GENTIME: 24 };
var SIG_OIDS = /* @__PURE__ */ new Map([
  ["1.2.840.10045.4.3.2", { hash: "SHA-256" }],
  ["1.2.840.10045.4.3.3", { hash: "SHA-384" }],
  ["1.2.840.10045.4.3.4", { hash: "SHA-512" }]
]);
var CURVE_OIDS = /* @__PURE__ */ new Map([
  ["1.2.840.10045.3.1.7", { curve: "P-256", size: 32 }],
  ["1.3.132.0.34", { curve: "P-384", size: 48 }],
  ["1.3.132.0.35", { curve: "P-521", size: 66 }]
]);
function readTLV(b, off) {
  if (off + 2 > b.length) throw new Error("der: truncated tag");
  const tag = b[off];
  if ((tag & 31) === 31) throw new Error("der: multi-byte tags not supported");
  let p = off + 1;
  let len = b[p++];
  if (len & 128) {
    const n = len & 127;
    if (n === 0) throw new Error("der: indefinite length is not valid DER");
    if (n > 4) throw new Error("der: length too large");
    if (p + n > b.length) throw new Error("der: truncated length");
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + b[p++];
  }
  const contentEnd = p + len;
  if (contentEnd > b.length) throw new Error("der: truncated content");
  return { tag, start: off, contentStart: p, contentEnd };
}
function expect(b, off, tag, what) {
  const t2 = readTLV(b, off);
  if (t2.tag !== tag) throw new Error(`der: expected ${what} (tag 0x${tag.toString(16)}), got 0x${t2.tag.toString(16)}`);
  return t2;
}
function children(b, t2) {
  const out = [];
  let p = t2.contentStart;
  while (p < t2.contentEnd) {
    const c = readTLV(b, p);
    out.push(c);
    p = c.contentEnd;
  }
  return out;
}
function oidString(b, t2) {
  const c = b.subarray(t2.contentStart, t2.contentEnd);
  if (!c.length) throw new Error("der: empty OID");
  const parts = [Math.floor(c[0] / 40), c[0] % 40];
  let v2 = 0;
  for (let i = 1; i < c.length; i++) {
    v2 = v2 * 128 + (c[i] & 127);
    if (!(c[i] & 128)) {
      parts.push(v2);
      v2 = 0;
    }
  }
  return parts.join(".");
}
function parseTime(b, t2) {
  const s = String.fromCharCode(...b.subarray(t2.contentStart, t2.contentEnd));
  let m;
  if (t2.tag === TAG.UTCTIME) {
    m = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(s);
    if (!m) throw new Error("der: bad UTCTime");
    const yy = Number(m[1]);
    return Date.UTC(yy >= 50 ? 1900 + yy : 2e3 + yy, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
  }
  if (t2.tag === TAG.GENTIME) {
    m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(s);
    if (!m) throw new Error("der: bad GeneralizedTime");
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
  }
  throw new Error("der: unsupported time tag");
}
function derSigToRaw(der, size) {
  const b = der instanceof Uint8Array ? der : new Uint8Array(der);
  const seq = expect(b, 0, TAG.SEQ, "signature SEQUENCE");
  const [rT, sT] = children(b, seq);
  if (!rT || !sT || rT.tag !== TAG.INT || sT.tag !== TAG.INT) throw new Error("der: bad ECDSA signature");
  const out = new Uint8Array(size * 2);
  for (const [i, t2] of [[0, rT], [1, sT]]) {
    let v2 = b.subarray(t2.contentStart, t2.contentEnd);
    while (v2.length > 1 && v2[0] === 0) v2 = v2.subarray(1);
    if (v2.length > size) throw new Error("der: ECDSA integer too large for curve");
    out.set(v2, i * size + (size - v2.length));
  }
  return out;
}
function parseCertificate(der) {
  const b = der instanceof Uint8Array ? der : new Uint8Array(der);
  const cert = expect(b, 0, TAG.SEQ, "Certificate");
  const [tbsT, algT, sigT] = children(b, cert);
  if (!tbsT || !algT || !sigT) throw new Error("der: Certificate needs 3 fields");
  if (sigT.tag !== TAG.BITSTRING) throw new Error("der: signatureValue must be a BIT STRING");
  const sigAlgOid = oidString(b, expect(b, algT.contentStart, TAG.OID, "signature algorithm"));
  const sigAlg = SIG_OIDS.get(sigAlgOid);
  if (!sigAlg) throw new Error(`der: unsupported signature algorithm ${sigAlgOid}`);
  if (b[sigT.contentStart] !== 0) throw new Error("der: signature BIT STRING has unused bits");
  const sigDer = b.subarray(sigT.contentStart + 1, sigT.contentEnd);
  const kids = children(b, tbsT);
  const base = kids[0] && kids[0].tag === 160 ? 1 : 0;
  const [serialT, innerAlgT, issuerT, validityT, subjectT, spkiT] = kids.slice(base, base + 6);
  if (!serialT || !innerAlgT || !issuerT || !validityT || !subjectT || !spkiT) throw new Error("der: malformed tbsCertificate");
  const innerOid = oidString(b, expect(b, innerAlgT.contentStart, TAG.OID, "inner signature algorithm"));
  if (innerOid !== sigAlgOid) throw new Error("der: signature algorithm mismatch between tbs and certificate");
  const [nbT, naT] = children(b, validityT);
  if (!nbT || !naT) throw new Error("der: malformed validity");
  const [spkiAlgT] = children(b, spkiT);
  const spkiAlgKids = children(b, spkiAlgT);
  if (spkiAlgKids.length < 2) throw new Error("der: SPKI algorithm needs a curve parameter");
  const keyOid = oidString(b, spkiAlgKids[0]);
  if (keyOid !== "1.2.840.10045.2.1") throw new Error(`der: not an EC public key (${keyOid})`);
  const curveOid = oidString(b, spkiAlgKids[1]);
  const curve = CURVE_OIDS.get(curveOid);
  if (!curve) throw new Error(`der: unsupported curve ${curveOid}`);
  let isCA = false;
  for (const k of kids.slice(base + 6)) {
    if (k.tag !== 163) continue;
    for (const ext of children(b, children(b, k)[0] || k)) {
      const extKids = children(b, ext);
      if (!extKids.length || oidString(b, extKids[0]) !== "2.5.29.19") continue;
      const octet = extKids[extKids.length - 1];
      const bcSeq = readTLV(b, octet.contentStart);
      const bcKids = children(b, bcSeq);
      isCA = !!(bcKids[0] && bcKids[0].tag === 1 && b[bcKids[0].contentStart] !== 0);
    }
  }
  return {
    tbs: b.subarray(tbsT.start, tbsT.contentEnd),
    sig: derSigToRaw(sigDer, curve.size),
    sigHash: sigAlg.hash,
    spki: b.slice(spkiT.start, spkiT.contentEnd),
    // copy: this is handed to WebCrypto, which wants its own buffer
    curve: curve.curve,
    size: curve.size,
    issuer: b.subarray(issuerT.start, issuerT.contentEnd),
    subject: b.subarray(subjectT.start, subjectT.contentEnd),
    notBefore: parseTime(b, nbT),
    notAfter: parseTime(b, naT),
    isCA
  };
}
function bytesEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
async function importSpki(cert) {
  return crypto.subtle.importKey("spki", cert.spki, { name: "ECDSA", namedCurve: cert.curve }, false, ["verify"]);
}
async function verifyChain(chainDer, { now = Date.now() } = {}) {
  if (!Array.isArray(chainDer) || chainDer.length < 2) throw new Error("chain: need an anchor and at least one certificate");
  const certs = chainDer.map((d, i) => {
    try {
      return parseCertificate(d);
    } catch (e) {
      throw new Error(`chain: certificate ${i} unparseable: ${e.message}`);
    }
  });
  for (let i = 1; i < certs.length; i++) {
    const child = certs[i];
    const parent = certs[i - 1];
    if (!bytesEqual(child.issuer, parent.subject)) throw new Error(`chain: certificate ${i} was not issued by certificate ${i - 1}`);
    if (i > 1 && !parent.isCA) throw new Error(`chain: certificate ${i - 1} signs but is not a CA`);
    if (now < child.notBefore) throw new Error(`chain: certificate ${i} is not yet valid`);
    if (now > child.notAfter) throw new Error(`chain: certificate ${i} has expired`);
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: child.sigHash }, await importSpki(parent), child.sig, child.tbs);
    if (!ok) throw new Error(`chain: certificate ${i} has a bad signature`);
  }
  return certs[certs.length - 1];
}

// spaces/public/sdk/4.31.0/nitroVerify.js
var NITRO_ROOT_G1_B64 = "MIICETCCAZagAwIBAgIRAPkxdWgbkK/hHUbMtOTn+FYwCgYIKoZIzj0EAwMwSTELMAkGA1UEBhMCVVMxDzANBgNVBAoMBkFtYXpvbjEMMAoGA1UECwwDQVdTMRswGQYDVQQDDBJhd3Mubml0cm8tZW5jbGF2ZXMwHhcNMTkxMDI4MTMyODA1WhcNNDkxMDI4MTQyODA1WjBJMQswCQYDVQQGEwJVUzEPMA0GA1UECgwGQW1hem9uMQwwCgYDVQQLDANBV1MxGzAZBgNVBAMMEmF3cy5uaXRyby1lbmNsYXZlczB2MBAGByqGSM49AgEGBSuBBAAiA2IABPwCVOumCMHzaHDimtqQvkY4MpJzbolL//Zy2YlES1BR5TSksfbb48C8WBoyt7F2Bw7eEtaaP+ohG2bnUs990d0JX28TcPQXCEPZ3BABIeTPYwEoCWZEh8l5YoQwTcU/9KNCMEAwDwYDVR0TAQH/BAUwAwEB/zAdBgNVHQ4EFgQUkCW1DdkFR+eWw5b6cp3PmanfS5YwDgYDVR0PAQH/BAQDAgGGMAoGCCqGSM49BAMDA2kAMGYCMQCjfy+Rocm9Xue4YnwWmNJVA44fA0P5W2OpYow9OYCVRaEevL8uO1XYru5xtMPWrfMCMQCi85sWBbJwKKXdS6BptQFuZbT73o/gBh1qUxl/nNr12UO8Yfwr6wPLb+6NIwLz3/Y=";
var COSE_ALG_ES384 = -35;
var MAX_DOC = 1 << 20;
var MAX_FIELD = 1024;
var MAX_CABUNDLE = 8;
function b64ToBytes(b643) {
  const s = String(b643).replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "");
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
var toHex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join("");
var isBytes = (x) => x instanceof Uint8Array;
var optBytes = (m, k) => {
  const v2 = m.get(k);
  if (v2 === null || v2 === void 0) return null;
  if (!isBytes(v2) || v2.length > MAX_FIELD) throw new Error(`attestation: bad ${k}`);
  return v2.length ? v2 : null;
};
function sigStructure(protectedBytes, payloadBytes) {
  return encodeArray([
    encodeText("Signature1"),
    encodeBytes(protectedBytes),
    encodeBytes(new Uint8Array(0)),
    // external_aad — always empty for Nitro
    encodeBytes(payloadBytes)
  ]);
}
function parseDocument(payloadBytes) {
  const m = decode(payloadBytes);
  if (!(m instanceof Map)) throw new Error("attestation: payload is not a map");
  const moduleId = m.get("module_id");
  if (typeof moduleId !== "string" || !moduleId || moduleId.length > MAX_FIELD) throw new Error("attestation: bad module_id");
  const digest = m.get("digest");
  if (digest !== "SHA384") throw new Error(`attestation: unexpected digest ${digest}`);
  const timestamp = m.get("timestamp");
  if (typeof timestamp !== "number" || !(timestamp > 0)) throw new Error("attestation: bad timestamp");
  const pcrsMap = m.get("pcrs");
  if (!(pcrsMap instanceof Map) || pcrsMap.size < 1 || pcrsMap.size > 32) throw new Error("attestation: bad pcrs");
  const pcrs = {};
  for (const [k, v2] of pcrsMap) {
    if (!Number.isInteger(k) || k < 0 || k > 31) throw new Error("attestation: bad PCR index");
    if (!isBytes(v2) || v2.length !== 32 && v2.length !== 48 && v2.length !== 64) throw new Error(`attestation: bad PCR${k}`);
    pcrs[k] = toHex(v2);
  }
  const certificate = m.get("certificate");
  if (!isBytes(certificate) || !certificate.length) throw new Error("attestation: missing certificate");
  const cabundle = m.get("cabundle");
  if (!Array.isArray(cabundle) || !cabundle.length || cabundle.length > MAX_CABUNDLE) throw new Error("attestation: bad cabundle");
  for (const c of cabundle) if (!isBytes(c) || !c.length) throw new Error("attestation: bad cabundle entry");
  return {
    moduleId,
    timestamp,
    digest,
    pcrs,
    certificate,
    cabundle,
    publicKey: optBytes(m, "public_key"),
    userData: optBytes(m, "user_data"),
    nonce: optBytes(m, "nonce")
  };
}
var MAX_PIN_SET = 2;
function acceptedSet(pin, label = "pin") {
  const list = (Array.isArray(pin) ? pin : [pin]).map((h) => String(h).toLowerCase());
  if (!list.length) throw new Error(`attestation: ${label} pins an empty set \u2014 that is not a check`);
  if (list.length > MAX_PIN_SET) throw new Error(`attestation: ${label} pins ${list.length} values; at most ${MAX_PIN_SET} (a rollover is {outgoing, incoming})`);
  return list;
}
async function verifyAttestation(cose, { root, now = Date.now(), maxAgeMs = 0, expectedPCRs = null, nonce = null, atDocTime = false, clockBoundMs = 0 } = {}) {
  const raw = cose instanceof Uint8Array ? cose : new Uint8Array(cose);
  if (!raw.length || raw.length > MAX_DOC) throw new Error("attestation: implausible document size");
  const cs = decode(raw);
  if (!Array.isArray(cs) || cs.length !== 4) throw new Error("attestation: not a COSE_Sign1 structure");
  const [protectedBytes, unprotected, payloadBytes, signature] = cs;
  if (!isBytes(protectedBytes) || !isBytes(payloadBytes) || !isBytes(signature)) throw new Error("attestation: malformed COSE_Sign1");
  if (!(unprotected instanceof Map)) throw new Error("attestation: malformed COSE header");
  const ph = protectedBytes.length ? decode(protectedBytes) : /* @__PURE__ */ new Map();
  if (!(ph instanceof Map) || ph.get(1) !== COSE_ALG_ES384) throw new Error("attestation: protected header must specify ES384");
  if (signature.length !== 96) throw new Error("attestation: ES384 signature must be 96 bytes");
  const doc = parseDocument(payloadBytes);
  const anchor = root ? root instanceof Uint8Array ? root : new Uint8Array(root) : b64ToBytes(NITRO_ROOT_G1_B64);
  const leaf = await verifyChain([anchor, ...doc.cabundle.slice(1), doc.certificate], { now: atDocTime && Number.isFinite(doc.timestamp) ? doc.timestamp : now });
  const ok = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-384" },
    await importSpki(leaf),
    signature,
    sigStructure(protectedBytes, payloadBytes)
  );
  if (!ok) throw new Error("attestation: COSE signature does not verify under the leaf certificate");
  if (atDocTime && clockBoundMs > 0 && Number.isFinite(doc.timestamp) && Math.abs(now - doc.timestamp) > clockBoundMs) {
    const h = Math.round(Math.abs(now - doc.timestamp) / 36e5);
    const e = new Error(`attestation: this device's clock is about ${h} hour${h === 1 ? "" : "s"} off the enclave's \u2014 check the date and time settings`);
    e.code = "clock_off";
    throw e;
  }
  if (maxAgeMs > 0 && now - doc.timestamp > maxAgeMs) {
    throw new Error(`attestation: document is ${Math.round((now - doc.timestamp) / 1e3)}s old`);
  }
  if (nonce) {
    const want = typeof nonce === "string" ? new TextEncoder().encode(nonce) : new Uint8Array(nonce);
    if (!doc.nonce || !bytesEqual(doc.nonce, want)) throw new Error("attestation: nonce does not match the challenge");
  }
  if (expectedPCRs) {
    const wanted = Object.entries(expectedPCRs);
    if (!wanted.length) throw new Error("attestation: expectedPCRs was empty \u2014 that is not a check");
    for (const [idx, pin] of wanted) {
      const n = Number(idx);
      if (!Number.isInteger(n) || n < 0 || n > 31) {
        throw new Error(`attestation: expectedPCRs key ${JSON.stringify(idx)} is not a PCR index (0-31)`);
      }
      const accepted = acceptedSet(pin, `PCR${idx}`);
      const got = doc.pcrs[n];
      if (!got) throw new Error(`attestation: PCR${idx} is absent from the document`);
      if (!accepted.includes(got)) throw new Error(`attestation: PCR${idx} mismatch
  expected ${accepted.join(" or ")}
  got      ${got}`);
    }
  }
  return { ok: true, ...doc, leaf };
}

// spaces/public/sdk/4.31.0/sentinelRelease.js
var BUILD_ENCLAVE_PCR0 = Object.freeze([
  "25cb6de479f201d4427c2fee766dd42e51010e5e0e8a887bee16815f58190d2494e5c4be75d3abe2f643eec00498528f",
  "36dbe54586374dbbdb30ea469e5474b479c34d984b871fd0a801b8d2de21f76defb21ab67907793afb862a9da17d5ffe",
  "3d628dfc2b0e5667042dca8bf28a19569f9559dff1a745e06fabf9be68d87aa06eaf3f6be0cfcaa7463924a7f62401a4",
  "cb1bbc550c6f89c3162eb96284f625d8a222fdeb319e67e940bdebc32d60241f34be10083d31c970f1135c17952fb026",
  "5efd30e7333e33104dcc238d6d876b4019ee7cb0c80ee423786473199225de8bb11eb5edbb60b787b1f87741e8876e34",
  "c6a8cbd0c05d8e003e75b266f1dde2a6426b7cd61f845e4b128e59063e40968b44f30d934bbe1925582fe33bbdd0b1d7",
  "f490096d57e4287146e8b8d7bf4c75f423984ca52199efab0ee8684fbee6cfe6ab82c72d54f05a38f24a0d4ad6e2f557",
  "41ec7e0e54beac5759fba7efa06c48081dbd96c7299c29c92a9c619036ce057cec357ad4ad71a165d7f881df120b043b",
  "9f0801335a952bdbac70b6793150738d7ce30bc3a0d520fec6f573de22a822aa5ef762f78648bc8608ca0b2eeccda556",
  "a145e8524bbe8764d4db6b81b4e18d72eae42e8b9e1c834e62e22aba18cce318f9eaa84942671c688c3eeb89ec30b0e8",
  "5d29c3691cd38f6c6ce0da2b2f9d1da82712d9da12a89c99d38a03cae6369ebe6ba7a1ab1060cfa9daf6a19228c7a2dc",
  "6c962286faed81c395bcf3d319011f91893cfec723c2dc7069ad8805980d77e99f75c94671881cc793794521fe5d2ff0",
  "578945d0342d346d72e50b36ffe74a3631e53e111bc010394108457e362d10830ebadcc7ec5ffa4445d5b10b9c522d28",
  "7e9f760db923c6f31fd18db06f6b60a53902beb6b0d80b91b5355d33c461e43bcddc31c08e2380ff9dc75c10909e6acb",
  "5b6bffe6953eef271a69e453072b6e202ae024cd3983fff3a637b7421a60ad92ab3fd19f8ae809e19182a3feebbe94c2",
  "551006e397efd43a619b370ef336a6a594d8a8338cd49860e54845330354c73afd3ba673360d50f78e5f1d702e19946b",
  "eecf817c561e633b30632ca434a28ad56ed46395d765172fedcc0742d8d5c9982845d6ce32b6451b943f4b6f0a55ea36",
  "3df18dce5385b467208bfa325d2f812bd622ef6def87ef97e63116310a896427db9f2c69d7c2631bccc9c65549b3d512",
  "a51fcaeafa6d188b46d11710442f981169304aa4feecc4b40263943966c3dd8ff9b986d30989b4152fa1540c85a76b5e",
  "f977e0490f5abfc77c311b426399bddd6909848bb8175db4142885c839e9cc23c3ca0047317b039883dce4b1a2efe096",
  "d5f13dff5647f5f4ee351dd9e1ba9348ecd39da88acd6ffd9c324897b0ca7563da974b08c2e84504a76dc98b48700b74",
  "2babe4262b2a00949eeef5b04a81327eb606dc347caaf507527d04f8847730a31dd26d6d7be3e0a672c537b51c914133",
  "25a0967ec1366bc0ec43e45e2f89c435adb1a3e54d8702d89599acb442337afcb36f8f64d51a6608cefb3bb1e4f6b8ed",
  "8665867cbb86ea3178f4179cf040fdec9e6df22bdd4f1e3d8df6b2d9096db5aecd8420b42203969bbe9446b585c78870",
  "ef738ca713ddc39dc29505d857c2aac22a0598a714163ae01e2879085e1c262cc5bde3c239b7ce76385d10c5910ed487",
  "41de07c0c12f388f9dc7d87cfa835edce2c58be42f6893f227002329d263285bf78bb209cd69c384dd7566097f2a3d47",
  "a77141c4ac00099cbdd9053e0190b70234aa2eccdb22cb358e9b8b0fef5bef6b7ad6d9b5eb73137244a3790f98869505",
  "70dde35fed128d1cb007f8c6edfa3de70e991955e1748aa500ad4685d1c752b1775565fb9a6d11c483969d5596e3b159",
  "f0ea83ee58b3a4a9ebe7c8c74f102eba17118711573b6ce773b6f31ed223564cbf215992b5a7a30462b70281ae624453",
  "f7adfbec8cf3a014f9585c7decc21bb03a50484339811ea3b44947d23fc16aff8eedb56346915b816e83fc5faad55e7a",
  "917f7d95eabd64eabd1145cc0898c08ff414037775fd416162002c4783b4f95dcb550c3c5493baadaf41eaceb0e7da0d",
  "74b1cbd4398f319a636de05d36eaa40953df4dc0bb86769f7ac4e0fe2c576f55b3c4a15a5583048ded80b0b4d303f55e",
  "420088665bd62edcba51dfbcc55cbc85611529985fde54b655a3476198a8f9421e02d1898db28180b153550ceeb66798"
]);
var enc = new TextEncoder();
var unb64 = (s) => Uint8Array.from(atob(String(s)), (c) => c.charCodeAt(0));
var hex = (u8) => [...new Uint8Array(u8)].map((b) => b.toString(16).padStart(2, "0")).join("");
var same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
var PROOFS = ["attestation", "signature", "rekor"];
async function sentinelPcrOfRelease(r, { builders = BUILD_ENCLAVE_PCR0, links = null, verify = verifyAttestation, site = chainFromSite } = {}) {
  const trusted = Array.isArray(links) && links.length ? await trustedBuilders(links, { anchors: builders, verify }) : builders;
  try {
    return await recordPcr(r, "standing-sentinel", trusted, verify);
  } catch (e) {
    if (!site || !/not made by a build enclave this app trusts/.test(String(e && e.message || e))) throw e;
    const all = [...Array.isArray(links) ? links : [], ...await site()];
    if (!all.length) throw e;
    return recordPcr(r, "standing-sentinel", await trustedBuilders(all, { anchors: builders, verify, max: Infinity }), verify);
  }
}
var _siteChain = null;
var CHAIN_KEEP_MS = 10 * 6e4;
var CHAIN_URLS = Object.freeze(["https://api.witbitz.chat/v1/trust/build-enclave.jsonl", "/audit/releases/build-enclave.jsonl"]);
function chainFromSite({ fetchFn = typeof fetch === "function" ? fetch : null, urls = CHAIN_URLS, now = Date.now } = {}) {
  if (!fetchFn) return Promise.resolve([]);
  const own = fetchFn === globalThis.fetch && urls === CHAIN_URLS;
  if (own && typeof process !== "undefined" && process.env && process.env.NODE_TEST_CONTEXT) return Promise.resolve([]);
  if (!own) return readChain(fetchFn, urls);
  if (_siteChain && now() - _siteChain.at < CHAIN_KEEP_MS) return _siteChain.p;
  const mine = { at: now(), p: null };
  _siteChain = mine;
  mine.p = readChain(fetchFn, urls).then((l) => {
    if (!l.length && _siteChain === mine) _siteChain = null;
    return l;
  });
  return mine.p;
}
function readChain(fetchFn, urls) {
  return (async () => {
    for (const u of urls) {
      try {
        const res = await fetchFn(u, { cache: "no-store" });
        if (!res || res.status !== 200 || /text\/html/.test(res.headers && res.headers.get && res.headers.get("content-type") || "")) continue;
        const l = linksOfLogText(await res.text());
        if (l.length) return l;
      } catch {
      }
    }
    return [];
  })();
}
function linksOfLogText(text) {
  const out = [];
  for (const l of String(text || "").split("\n")) {
    try {
      const r = JSON.parse(l);
      if (r && r.subject === "build-enclave" && r.verdict === "pass") out.push(r);
    } catch {
    }
  }
  return out.reverse();
}
var BUILD_ENCLAVE_DENY = Object.freeze([]);
var LINKS_MAX = 4;
var verified = /* @__PURE__ */ new Map();
async function trustedBuilders(links = [], { anchors = BUILD_ENCLAVE_PCR0, deny = BUILD_ENCLAVE_DENY, verify = verifyAttestation, max = LINKS_MAX } = {}) {
  const denied = new Set((deny || []).map((x) => String(x).toLowerCase()));
  const trusted = new Set((anchors || []).map((x) => String(x).toLowerCase()).filter((x) => !denied.has(x)));
  const cache = verify === verifyAttestation;
  let pending = Array.isArray(links) ? links.slice(0, max) : [];
  for (let grew = true; grew && pending.length; ) {
    grew = false;
    const left = [];
    for (const l of pending) {
      try {
        const sig = l && l.signature && typeof l.signature.sig === "string" ? l.signature.sig : "";
        const known = sig && cache ? verified.get(sig) : null;
        let p;
        if (known && trusted.has(known.builder) && String(l.measurement && l.measurement.pcr0 || "").toLowerCase() === known.pcr0) p = known.pcr0;
        else {
          const got = await recordPcrBy(l, "build-enclave", [...trusted], verify);
          p = got.pcr0;
          if (sig && cache) {
            if (verified.size >= 4096) verified.delete(verified.keys().next().value);
            verified.set(sig, got);
          }
        }
        if (!denied.has(p) && !trusted.has(p)) {
          trusted.add(p);
          grew = true;
        }
      } catch (e) {
        if (/not made by a build enclave this app trusts/.test(String(e && e.message || e))) left.push(l);
      }
    }
    pending = left;
  }
  return [...trusted];
}
async function recordPcr(r, subject, builders, verify) {
  return (await recordPcrBy(r, subject, builders, verify)).pcr0;
}
async function recordPcrBy(r, subject, builders, verify = verifyAttestation, reg = "pcr0") {
  if (!r || typeof r !== "object") throw new Error("no release record came with the attestation");
  if (r.subject !== subject || r.verdict !== "pass") throw new Error(`the record is not a passing ${subject} release`);
  const repro = Array.isArray(r.checks) && r.checks.find((c) => c && c.name === "reproducible-build");
  if (!repro || repro.ok !== true) throw new Error("the record does not say the image was rebuilt from its source");
  const pcr0 = String(r.measurement && r.measurement[reg] || "").toLowerCase();
  if (!/^[0-9a-f]{96}$/.test(pcr0) || r.claim && String(r.claim[reg] || "").toLowerCase() !== pcr0) throw new Error("the record names no single " + reg.toUpperCase());
  if (!r.attestation || !r.attestation.doc || !r.signature || !r.signature.key || !r.signature.sig) throw new Error("the record carries no proof");
  const rest = {};
  for (const [k, v2] of Object.entries(r)) if (!PROOFS.includes(k)) rest[k] = v2;
  const art = enc.encode(JSON.stringify(rest));
  const doc = await verify(unb64(r.attestation.doc), { atDocTime: true });
  const builder = String(doc.pcrs && doc.pcrs[0] || "").toLowerCase();
  if (!builders.includes(builder)) throw new Error("the record was not made by a build enclave this app trusts");
  const want = enc.encode(JSON.stringify({ role: "build-enclave", verdict: hex(await crypto.subtle.digest("SHA-256", art)) }));
  if (!doc.userData || !same(new Uint8Array(doc.userData), want)) throw new Error("the build enclave's attestation is not for this record");
  const spki = unb64(r.signature.key);
  if (!doc.publicKey || !same(new Uint8Array(doc.publicKey), spki)) throw new Error("the record is not signed by the key the build enclave attested");
  const key = await crypto.subtle.importKey("spki", spki, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, derSigToRaw(unb64(r.signature.sig), 32), art);
  if (!ok) throw new Error("the record's signature does not verify");
  return { pcr0, builder };
}

// spaces/public/sdk/4.31.0/noble-mlkem.js
var Pt = Object.defineProperty;
var Ct = (t2, e, n) => e in t2 ? Pt(t2, e, { enumerable: true, configurable: true, writable: true, value: n }) : t2[e] = n;
var S = (t2, e, n) => Ct(t2, typeof e != "symbol" ? e + "" : e, n);
var q = BigInt(4294967295);
var yt = BigInt(32);
function Mt(t2, e = false) {
  return e ? { h: Number(t2 & q), l: Number(t2 >> yt & q) } : { h: Number(t2 >> yt & q) | 0, l: Number(t2 & q) | 0 };
}
function ht(t2, e = false) {
  let n = t2.length, s = new Uint32Array(n), o = new Uint32Array(n);
  for (let r = 0; r < n; r++) {
    let { h: c, l: f } = Mt(t2[r], e);
    [s[r], o[r]] = [c, f];
  }
  return [s, o];
}
function ot(t2) {
  return t2 instanceof Uint8Array || ArrayBuffer.isView(t2) && t2.constructor.name === "Uint8Array" && "BYTES_PER_ELEMENT" in t2 && t2.BYTES_PER_ELEMENT === 1;
}
var Q = (t2) => t2 ? `"${t2}" ` : "";
function R(t2, e = "") {
  if (typeof t2 != "number") throw new TypeError(Q(e) + "expected number, got " + typeof t2);
  if (!Number.isSafeInteger(t2) || t2 < 0) throw new RangeError(Q(e) + "expected integer >= 0, got " + t2);
  return t2;
}
function xt(t2, e = "") {
  if (typeof t2 != "boolean") throw new TypeError(Q(e) + "expected boolean, got type=" + typeof t2);
  return t2;
}
function H(t2, e, n = "") {
  if (ot(t2) && (e === void 0 || t2.length === e)) return t2;
  e !== void 0 && R(e, "length");
  let s = ot(t2), o = e !== void 0 ? ` of length ${e}` : "", r = s ? `length=${t2.length}` : `type=${typeof t2}`, c = Q(n) + "expected Uint8Array" + o + ", got " + r;
  throw s ? new RangeError(c) : new TypeError(c);
}
var zt = (t2, e) => {
  if (t2 === null || typeof t2 != "object" || Array.isArray(t2)) throw new TypeError((e === "object" ? "" : `"${e}" `) + "expected object, got type=" + typeof t2);
};
var gt = (t2, e) => {
  zt(t2, e);
  let n = Object.getPrototypeOf(t2);
  if (n !== Object.prototype && n !== null) throw new TypeError(`"${e}" expected plain object`);
  if (Object.hasOwn(t2, "__proto__")) throw new TypeError(`"${e}.__proto__" is not allowed`);
};
function st(t2, e = true) {
  if (t2.destroyed) throw new Error("hash was destroyed");
  if (e && t2.finished) throw new Error("digest() was already called");
}
function wt(t2, e) {
  H(t2, void 0, "output");
  let n = e.outputLen;
  if (!(t2.length >= n)) throw new RangeError('"output" expected length >= ' + n);
}
function D(t2) {
  return new Uint32Array(t2.buffer, t2.byteOffset, Math.floor(t2.byteLength / 4));
}
function ct(...t2) {
  for (let e = 0; e < t2.length; e++) t2[e].fill(0);
}
var bt = new Uint8Array(new Uint32Array([287454020]).buffer)[0] === 68;
function Dt(t2) {
  return t2 << 24 & 4278190080 | t2 << 8 & 16711680 | t2 >>> 8 & 65280 | t2 >>> 24 & 255;
}
function Xt(t2) {
  for (let e = 0; e < t2.length; e++) t2[e] = Dt(t2[e]);
  return t2;
}
var M = bt ? (t2) => t2 : Xt;
function it(t2, e, n = "opts") {
  return gt(t2, "defaults"), e !== void 0 && gt(e, n), Object.assign(/* @__PURE__ */ Object.create(null), t2, e);
}
function ft(t2, e = {}) {
  if (typeof t2 != "function") throw new TypeError('"hashCons" expected function, got type=' + typeof t2);
  e = it({}, e, "info");
  let n = (o, r) => t2(r).update(o).digest(), s = t2(void 0);
  return n.outputLen = s.outputLen, n.blockLen = s.blockLen, n.canXOF = s.canXOF, n.create = (o) => t2(o), Object.assign(n, e), Object.freeze(n);
}
function mt(t2 = 32) {
  R(t2, "bytesLength");
  let e = typeof globalThis == "object" ? globalThis.crypto : null;
  if (typeof e?.getRandomValues != "function") throw new Error("crypto.getRandomValues must be defined");
  if (t2 > 65536) throw new RangeError(`"bytesLength" expected <= 65536, got ${t2}`);
  return e.getRandomValues(new Uint8Array(t2));
}
var X = (t2) => ({ oid: Uint8Array.from([6, 9, 96, 134, 72, 1, 101, 3, 4, 2, t2]) });
var vt = BigInt(0);
var v = BigInt(1);
var Vt = BigInt(2);
var Zt = BigInt(7);
var Gt = BigInt(256);
var Yt = BigInt(113);
var Ot = [];
var At = [];
var Bt = [];
for (let t2 = 0, e = v, n = 1, s = 0; t2 < 24; t2++) {
  [n, s] = [s, (2 * n + 3 * s) % 5], Ot.push(2 * (5 * s + n)), At.push((t2 + 1) * (t2 + 2) / 2 % 64);
  let o = vt;
  for (let r = 0; r < 7; r++) e = (e << v ^ (e >> Zt) * Yt) % Gt, e & Vt && (o ^= v << (v << BigInt(r)) - v);
  Bt.push(o);
}
var kt = ht(Bt, true);
var qt = kt[0];
var Qt = kt[1];
var Jt = (t2, e, n) => t2 << n | e >>> 32 - n;
var Wt = (t2, e, n) => e << n | t2 >>> 32 - n;
var te = (t2, e, n) => e << n - 32 | t2 >>> 64 - n;
var ee = (t2, e, n) => t2 << n - 32 | e >>> 64 - n;
var Et = (t2, e, n) => n > 32 ? te(t2, e, n) : Jt(t2, e, n);
var Tt = (t2, e, n) => n > 32 ? ee(t2, e, n) : Wt(t2, e, n);
var z = new Uint32Array(10);
function ne(t2, e = 24) {
  if (!(t2 instanceof Uint32Array)) throw new TypeError('"s" expected Uint32Array(50), got type=' + typeof t2);
  if (t2.length !== 50) throw new RangeError('"s" expected Uint32Array(50), got length=' + t2.length);
  if (R(e, "rounds"), e < 1 || e > 24) throw new Error('"rounds" expected integer 1..24');
  for (let n = 24 - e; n < 24; n++) {
    for (let r = 0; r < 10; r++) z[r] = t2[r] ^ t2[r + 10] ^ t2[r + 20] ^ t2[r + 30] ^ t2[r + 40];
    for (let r = 0; r < 10; r += 2) {
      let c = (r + 8) % 10, f = (r + 2) % 10, p = z[f], a = z[f + 1], k = Et(p, a, 1) ^ z[c], x = Tt(p, a, 1) ^ z[c + 1];
      for (let _ = 0; _ < 50; _ += 10) t2[r + _] ^= k, t2[r + _ + 1] ^= x;
    }
    let s = t2[2], o = t2[3];
    for (let r = 0; r < 24; r++) {
      let c = At[r], f = Et(s, o, c), p = Tt(s, o, c), a = Ot[r];
      s = t2[a], o = t2[a + 1], t2[a] = f, t2[a + 1] = p;
    }
    for (let r = 0; r < 50; r += 10) {
      let c = t2[r], f = t2[r + 1], p = t2[r + 2], a = t2[r + 3];
      t2[r] ^= ~t2[r + 2] & t2[r + 4], t2[r + 1] ^= ~t2[r + 3] & t2[r + 5], t2[r + 2] ^= ~t2[r + 4] & t2[r + 6], t2[r + 3] ^= ~t2[r + 5] & t2[r + 7], t2[r + 4] ^= ~t2[r + 6] & t2[r + 8], t2[r + 5] ^= ~t2[r + 7] & t2[r + 9], t2[r + 6] ^= ~t2[r + 8] & c, t2[r + 7] ^= ~t2[r + 9] & f, t2[r + 8] ^= ~c & p, t2[r + 9] ^= ~f & a;
    }
    t2[0] ^= qt[n], t2[1] ^= Qt[n];
  }
  ct(z);
}
var J = class t {
  constructor(e, n, s, o = false, r = 24) {
    S(this, "state");
    S(this, "pos", 0);
    S(this, "posOut", 0);
    S(this, "finished", false);
    S(this, "state32");
    S(this, "destroyed", false);
    S(this, "blockLen");
    S(this, "suffix");
    S(this, "outputLen");
    S(this, "canXOF");
    S(this, "enableXOF", false);
    S(this, "rounds");
    if (R(e, "blockLen"), R(n, "suffix"), R(r, "rounds"), xt(o, "enableXOF"), this.blockLen = e, this.suffix = n, this.outputLen = s, this.enableXOF = o, this.canXOF = o, this.rounds = r, R(s, "outputLen"), !(0 < e && e < 200)) throw new Error('"blockLen" must be 1..199');
    this.state = new Uint8Array(200), this.state32 = D(this.state);
  }
  clone() {
    return this._cloneInto();
  }
  keccak() {
    M(this.state32), ne(this.state32, this.rounds), M(this.state32), this.posOut = 0, this.pos = 0;
  }
  update(e) {
    st(this), H(e);
    let { blockLen: n, state: s, state32: o } = this, r = e.length, c = n % 4 === 0 && e.byteOffset % 4 === 0, f = n / 4, p = c && r >= n ? D(e) : void 0;
    for (let a = 0; a < r; ) {
      if (p !== void 0 && this.pos === 0 && a % 4 === 0 && r - a >= n) {
        for (let x = 0, _ = a / 4; x < f; x++) o[x] ^= p[_ + x];
        a += n, this.pos = n, this.keccak();
        continue;
      }
      let k = Math.min(n - this.pos, r - a);
      for (let x = 0; x < k; x++) s[this.pos++] ^= e[a++];
      this.pos === n && this.keccak();
    }
    return this;
  }
  finish() {
    if (this.finished) return;
    this.finished = true;
    let { state: e, suffix: n, pos: s, blockLen: o } = this;
    e[s] ^= n, (n & 128) !== 0 && s === o - 1 && this.keccak(), e[o - 1] ^= 128, this.keccak();
  }
  writeInto(e) {
    st(this, false), H(e), this.finish();
    let n = this.state, { blockLen: s } = this;
    for (let o = 0, r = e.length; o < r; ) {
      this.posOut >= s && this.keccak();
      let c = Math.min(s - this.posOut, r - o);
      e.set(n.subarray(this.posOut, this.posOut + c), o), this.posOut += c, o += c;
    }
    return e;
  }
  xofInto(e) {
    if (!this.enableXOF) throw new Error("XOF is not enabled");
    return this.writeInto(e);
  }
  xof(e) {
    return R(e), this.xofInto(new Uint8Array(e));
  }
  digestInto(e) {
    if (wt(e, this), this.finished) throw new Error("digest() was already called");
    this.writeInto(e.length === this.outputLen ? e : e.subarray(0, this.outputLen)), this.destroy();
  }
  digest() {
    let e = new Uint8Array(this.outputLen);
    return this.digestInto(e), e;
  }
  destroy() {
    this.destroyed = true, ct(this.state);
  }
  _cloneInto(e) {
    let { blockLen: n, suffix: s, outputLen: o, rounds: r, enableXOF: c } = this;
    return e || (e = new t(n, s, o, c, r)), e.blockLen = n, e.state32.set(this.state32), e.pos = this.pos, e.posOut = this.posOut, e.finished = this.finished, e.rounds = r, e.suffix = s, e.outputLen = o, e.enableXOF = c, e.canXOF = this.canXOF, e.destroyed = this.destroyed, e;
  }
};
var _t = (t2, e, n, s = {}) => ft(() => new J(e, t2, n), s);
var Lt = _t(6, 136, 32, X(8));
var Ut = _t(6, 72, 64, X(10));
var $t = (t2, e, n, s = {}) => ft((o = {}) => (o = it({}, o), new J(e, t2, o.dkLen === void 0 ? n : o.dkLen, true)), s);
var jt = $t(31, 168, 16, X(11));
var W = $t(31, 136, 32, X(12));
function ut(t2, e = "object") {
  if (t2 === null || typeof t2 != "object" || Array.isArray(t2)) throw new TypeError(e === "object" ? "expected valid options object" : `"${e}" expected object, got type=${typeof t2}`);
  return t2;
}
function It(t2, e = {}, n = {}, s = "object") {
  ut(t2, s), ut(e, "fields"), ut(n, "optFields");
  function o(c, f, p) {
    let a = s === "object" ? `param "${String(c)}"` : `"${s}.${String(c)}"`, k = t2[c];
    if (!Object.hasOwn(t2, c) && (p ? k !== void 0 : f !== "function")) throw new TypeError(`${a} is invalid: expected own property`);
    if (p && k === void 0) return;
    let x = typeof k;
    if (x !== f || k === null) throw new TypeError(`${a} is invalid: expected ${f}, got ${x}`);
  }
  let r = (c, f) => Object.entries(c).forEach(([p, a]) => o(p, a, f));
  r(e, false), r(n, true);
}
function V(t2, e = "n") {
  if (typeof t2 != "number") throw new TypeError(`wrong u32 integer "${e}": expected number, got type=${typeof t2}`);
  if (!Number.isSafeInteger(t2) || t2 < 0 || t2 > 4294967295) throw new RangeError(`wrong u32 integer "${e}": expected 0..4294967295, got ${t2}`);
  return t2;
}
function Ht(t2) {
  return V(t2, "x"), (t2 & t2 - 1) === 0 && t2 !== 0;
}
function pt(t2, e) {
  if (V(t2), typeof e != "number") throw new TypeError('"bits" expected number, got type=' + typeof e);
  if (!Number.isSafeInteger(e) || e < 0 || e > 32) throw new Error(`expected integer 0 <= bits <= 32, got ${e}`);
  let n = 0;
  for (let s = 0; s < e; s++, t2 >>>= 1) n = n << 1 | t2 & 1;
  return n >>> 0;
}
function Rt(t2) {
  return V(t2), 31 - Math.clz32(t2);
}
function St(t2) {
  if (!t2 || typeof t2 != "object" || typeof t2.length != "number") throw new TypeError('"values" expected array-like, got type=' + typeof t2);
  let e = t2.length;
  if (!Ht(e)) throw new Error("expected positive power-of-two length, got " + e);
  let n = Rt(e);
  for (let s = 0; s < e; s++) {
    let o = pt(s, n);
    if (s < o) {
      let r = t2[s];
      t2[s] = t2[o], t2[o] = r;
    }
  }
  return t2;
}
var at = (t2, e) => {
  It(e, { N: "number", roots: "object", dit: "boolean" }, { invertButterflies: "boolean", skipStages: "number", brp: "boolean" }, "coreOpts");
  let { N: n, roots: s, dit: o, invertButterflies: r = false, skipStages: c = 0, brp: f = true } = e;
  V(n, "coreOpts.N");
  let p = Rt(n);
  if (!Ht(n)) throw new Error("FFT: Polynomial size should be power of two");
  V(c, "coreOpts.skipStages");
  let a = p === 0 ? 0 : p - 1;
  if (c > a) throw new Error(`FFT: wrong skipStages: expected 0 <= skipStages <= ${a}`);
  if (s.length !== n) throw new Error(`FFT: wrong roots length: expected ${n}, got ${s.length}`);
  let k = o !== r;
  return (x) => {
    if (x.length !== n) throw new Error("FFT: wrong Polynomial length");
    o && f && St(x);
    for (let _ = 0, m = 1; _ < p - c; _++) {
      let E = o ? _ + 1 + c : p - _, A = 1 << E, B = A >> 1, b = n >> E;
      for (let T = 0; T < n; T += A) for (let i = 0, u = m++; i < B; i++) {
        let d = r ? o ? n - u : u : i * b, w = T + i, l = T + i + B, y = s[d], g = x[l], O = x[w];
        if (k) {
          let h = t2.mul(g, y);
          x[w] = t2.add(O, h), x[l] = t2.sub(O, h);
        } else r ? (x[w] = t2.add(g, O), x[l] = t2.mul(t2.sub(g, O), y)) : (x[w] = t2.add(O, g), x[l] = t2.mul(t2.sub(O, g), y));
      }
    }
    return !o && f && St(x), x;
  };
};
var K = H;
var tt = mt;
function re(t2, e, n = () => {
}) {
  if (!Array.isArray(t2)) throw new TypeError(`"${e}" expected array, got type=${typeof t2}`);
  for (let s = 0; s < t2.length; s++) n(t2[s], `${e}[${s}]`);
  return t2;
}
function F(t2, e) {
  if (t2 = H(t2), e = H(e), t2.length !== e.length) return false;
  let n = 0;
  for (let s = 0; s < t2.length; s++) n |= t2[s] ^ e[s];
  return n === 0;
}
function dt(t2) {
  return new Uint8Array(H(t2));
}
function Z(t2, ...e) {
  let n = (o) => typeof o == "number" ? o : o.bytesLen, s = e.reduce((o, r) => o + n(r), 0);
  return { bytesLen: s, encode: (o) => {
    let r = new Uint8Array(s);
    for (let c = 0, f = 0; c < e.length; c++) {
      let p = e[c], a = n(p), k = typeof p == "number" ? o[c] : p.encode(o[c]);
      H(k, a, t2), r.set(k, f), typeof p != "number" && k.fill(0), f += a;
    }
    return r;
  }, decode: (o) => {
    H(o, s, t2);
    let r = [];
    for (let c of e) {
      let f = n(c), p = o.subarray(0, f);
      r.push(typeof c == "number" ? p : c.decode(p)), o = o.subarray(f);
    }
    return r;
  } };
}
function et(t2, e) {
  let n = t2, s = e * n.bytesLen;
  return { bytesLen: s, encode: (o) => {
    let r = re(o, "u");
    if (r.length !== e) throw new RangeError(`vecCoder.encode: wrong length=${r.length}. Expected: ${e}`);
    let c = new Uint8Array(s);
    for (let f = 0, p = 0; f < r.length; f++) {
      let a = n.encode(r[f]);
      c.set(a, p), a.fill(0), p += a.length;
    }
    return c;
  }, decode: (o) => {
    H(o, s);
    let r = [];
    for (let c = 0; c < o.length; c += n.bytesLen) r.push(n.decode(o.subarray(c, c + n.bytesLen)));
    return r;
  } };
}
function L(...t2) {
  for (let e of t2) if (Array.isArray(e)) for (let n of e) n.fill(0);
  else e.fill(0);
}
function nt(t2) {
  if (R(t2, "bits"), t2 > 32) throw new RangeError('"bits" expected <= 32, got ' + t2);
  return t2 === 32 ? 4294967295 : ~(-1 << t2) >>> 0;
}
var Kt = (t2) => {
  let { newPoly: e, N: n, Q: s, F: o, ROOT_OF_UNITY: r, brvBits: c, isKyber: f } = t2, p = (i, u = s) => {
    let d = i % u | 0;
    return (d >= 0 ? d | 0 : u + d | 0) | 0;
  }, a = (i, u = s) => {
    let d = p(i, u) | 0;
    return (d > u >> 1 ? d - u | 0 : d) | 0;
  };
  function k() {
    let i = e(n);
    for (let u = 0; u < n; u++) {
      let d = pt(u, c), w = BigInt(r) ** BigInt(d) % BigInt(s);
      i[u] = Number(w) | 0;
    }
    return i;
  }
  let x = k(), _ = (i) => {
    throw new Error("not implemented");
  }, m = f ? { add: (i, u) => {
    let d = i + u | 0;
    return d >= s ? d - s | 0 : d;
  }, sub: (i, u) => {
    let d = i - u | 0;
    return d < 0 ? d + s | 0 : d;
  }, mul: (i, u) => p((i | 0) * (u | 0)) | 0, inv: _ } : { add: (i, u) => p((i | 0) + (u | 0)) | 0, sub: (i, u) => p((i | 0) - (u | 0)) | 0, mul: (i, u) => p((i | 0) * (u | 0)) | 0, inv: _ }, E = { N: n, roots: x, invertButterflies: true, skipStages: f ? 1 : 0, brp: false }, A = at(m, { dit: false, ...E }), B = at(m, { dit: true, ...E }), b = { encode: (i) => A(i), decode: (i) => {
    B(i);
    for (let u = 0; u < i.length; u++) i[u] = p(o * i[u]);
    return i;
  } };
  return { mod: p, smod: a, nttZetas: x, NTT: { encode: (i) => b.encode(i), decode: (i) => b.decode(i) }, bitsCoder: (i, u) => {
    for (let l = 0, y = 0; l < n; l++) y += i, y > 32 && nt(y), y %= 8;
    let d = nt(i), w = i * (n / 8);
    return { bytesLen: w, encode: (l) => {
      let y = l, g = new Uint8Array(w);
      for (let O = 0, h = 0, j = 0, N = 0; O < y.length; O++) for (h |= (u.encode(y[O]) & d) << j, j += i; j >= 8; j -= 8, h >>= 8) g[N++] = h & 255;
      return g;
    }, decode: (l) => {
      let y = e(n);
      for (let g = 0, O = 0, h = 0, j = 0; g < l.length; g++) for (O |= l[g] << h, h += 8; h >= i; h -= i, O >>= i) y[j++] = u.decode(O & d);
      return y;
    } };
  } };
};
var oe = (t2) => (e, n) => {
  n || (n = t2.blockLen);
  let s = new Uint8Array(e.length + 2);
  s.set(e);
  let o = e.length, r = new Uint8Array(n), c = t2.create({}), f = 0, p = 0;
  return { stats: () => ({ calls: f, xofs: p }), get: (a, k) => (s[o + 0] = a, s[o + 1] = k, c.destroy(), c = t2.create({}).update(s), f++, () => (p++, c.xofInto(r))), clean: () => {
    c.destroy(), L(r, s);
  } };
};
var Nt = oe(jt);
var $ = 256;
var U = 3329;
var se = 3303;
var ce = 17;
var I = Kt({ N: $, Q: U, F: se, ROOT_OF_UNITY: ce, newPoly: (t2) => new Uint16Array(t2), brvBits: 7, isKyber: true });
var ie = Object.freeze({ 512: Object.freeze({ N: $, Q: U, K: 2, ETA1: 3, ETA2: 2, du: 10, dv: 4, RBGstrength: 128 }), 768: Object.freeze({ N: $, Q: U, K: 3, ETA1: 2, ETA2: 2, du: 10, dv: 4, RBGstrength: 192 }), 1024: Object.freeze({ N: $, Q: U, K: 4, ETA1: 2, ETA2: 2, du: 11, dv: 5, RBGstrength: 256 }) });
var fe = (t2) => {
  if (t2 >= 12) return { encode: (n) => n, decode: (n) => n >= U ? n - U : n };
  let e = 2 ** (t2 - 1);
  return { encode: (n) => ((n << t2) + U / 2) / U, decode: (n) => n * U + e >>> t2 };
};
var ue = (t2) => I.bitsCoder(t2, t2 === 12 ? { encode: (e) => e, decode: (e) => e >= U ? e - U : e } : { encode: (e) => e, decode: (e) => e });
var G = (t2) => t2 === 12 ? ue(12) : I.bitsCoder(t2, fe(t2));
function P(t2, e) {
  let n = t2, s = e;
  for (let o = 0; o < $; o++) {
    let r = n[o] + s[o];
    n[o] = r >= U ? r - U : r;
  }
}
function pe(t2, e) {
  let n = t2, s = e;
  for (let o = 0; o < $; o++) {
    let r = n[o] - s[o];
    n[o] = r < 0 ? r + U : r;
  }
}
function ae(t2, e, n, s, o) {
  let r = I.mod(I.mod(e * s) * o + t2 * n), c = I.mod(t2 * s + e * n);
  return { c0: r, c1: c };
}
function rt(t2, e) {
  let n = t2, s = e;
  for (let o = 0; o < $ / 2; o++) {
    let r = I.nttZetas[64 + (o >> 1)];
    o & 1 && (r = -r);
    let { c0: c, c1: f } = ae(n[2 * o + 0], n[2 * o + 1], s[2 * o + 0], s[2 * o + 1], r);
    n[2 * o + 0] = c, n[2 * o + 1] = f;
  }
  return n;
}
function lt(t2) {
  let e = t2, n = new Uint16Array($);
  for (let s = 0; s < $; ) {
    let o = e();
    if (o.length % 3) throw new Error("SampleNTT: unaligned block");
    for (let r = 0; s < $ && r + 3 <= o.length; r += 3) {
      let c = (o[r + 0] >> 0 | o[r + 1] << 8) & 4095, f = (o[r + 1] >> 4 | o[r + 2] << 4) & 4095;
      c < U && (n[s++] = c), s < $ && f < U && (n[s++] = f);
    }
  }
  return n;
}
var de = (t2, e) => {
  let n = new Uint16Array($), s = D(t2);
  M(s);
  let o = 0;
  for (let r = 0, c = 0, f = 0, p = 0; r < s.length; r++) {
    let a = s[r];
    for (let k = 0; k < 32; k++) f += a & 1, a >>= 1, o += 1, o === e ? (p = f, f = 0) : o === 2 * e && (n[c++] = I.mod(p - f), f = 0, o = 0);
  }
  if (M(s), o) throw new Error(`sampleCBD: leftover bits: ${o}`);
  return n;
};
function Y(t2, e, n, s) {
  return de(t2(s * $ / 4, e, n), s);
}
var le = (t2) => {
  let e = t2, { K: n, PRF: s, XOF: o, HASH512: r, ETA1: c, ETA2: f, du: p, dv: a } = e, k = G(1), x = G(a), _ = G(p), m = Z("publicKey", et(G(12), n), 32), E = et(G(12), n), A = Z("ciphertext", et(_, n), x), B = Z("seed", 32, 32), b = (T, i, u, d) => {
    let w = [];
    for (let h = 0; h < n; h++) w.push(I.NTT.encode(Y(s, d, h, c)));
    let l = new Uint16Array($), y = [];
    for (let h = 0; h < n; h++) {
      let j = Y(s, d, n + h, f), N = new Uint16Array($);
      for (let C = 0; C < n; C++) {
        let Ft = i(h, C);
        P(N, rt(Ft, w[C]));
      }
      P(j, I.NTT.decode(N)), y.push(j), P(l, rt(T[h], w[h])), L(N);
    }
    let g = Y(s, d, 2 * n, f);
    P(g, I.NTT.decode(l));
    let O = k.decode(u);
    return P(O, g), L(T, w, l, g), A.encode([y, O]);
  };
  return { secretCoder: E, lengths: { secretKey: E.bytesLen, publicKey: m.bytesLen, cipherText: A.bytesLen }, keygen: (T) => {
    K(T, 32, "seed");
    let i = new Uint8Array(33);
    i.set(T), i[32] = n;
    let u = r(i), [d, w] = B.decode(u), l = [], y = [];
    for (let h = 0; h < n; h++) l.push(I.NTT.encode(Y(s, w, h, c)));
    let g = o(d);
    for (let h = 0; h < n; h++) {
      let j = I.NTT.encode(Y(s, w, n + h, c));
      for (let N = 0; N < n; N++) {
        let C = lt(g.get(N, h));
        P(j, rt(C, l[N]));
      }
      y.push(j);
    }
    g.clean();
    let O = { publicKey: m.encode([y, d]), secretKey: E.encode(l) };
    return L(d, w, l, y, i, u), O;
  }, encrypt: (T, i, u) => {
    let [d, w] = m.decode(T), l = o(w), y = b(d, (g, O) => lt(l.get(g, O)), i, u);
    return l.clean(), y;
  }, prepare: (T) => {
    let [i, u] = m.decode(T), d = o(u), w = [];
    for (let l = 0; l < n; l++) for (let y = 0; y < n; y++) w.push(lt(d.get(l, y)));
    return d.clean(), { encrypt: (l, y) => b(i.map((g) => g.slice()), (g, O) => w[g * n + O].slice(), l, y), clean: () => L(i, w) };
  }, decrypt: (T, i) => {
    let [u, d] = A.decode(T), w = E.decode(i), l = new Uint16Array($);
    for (let g = 0; g < n; g++) P(l, rt(w[g], I.NTT.encode(u[g])));
    pe(d, I.NTT.decode(l));
    let y = k.encode(d);
    return L(l, w, u, d), y;
  } };
};
function ye(t2) {
  let e = t2, n = le(e), { HASH256: s, HASH512: o, KDF: r } = e, { secretCoder: c, lengths: f } = n, p = Z("secretKey", f.secretKey, f.publicKey, 32, 32), a = 32, k = 64, x = (m, E) => {
    let A = m.subarray(0, 384 * e.K), B = c.encode(c.decode(dt(A))), b = F(B, A);
    if (L(B), !b) throw new Error(`ML-KEM.${E}: wrong publicKey modulus`);
  }, _ = Object.freeze({ ...f, seed: 64, msg: a, msgRand: a, secretKey: p.bytesLen });
  return Object.freeze({ info: Object.freeze({ type: "ml-kem" }), lengths: _, keygen: (m) => {
    let E = m === void 0, A = E ? tt(k) : m, B, b;
    try {
      K(A, k, "seed");
      let T = n.keygen(A.subarray(0, 32)), i = T.publicKey;
      B = T.secretKey, b = s(i);
      let u = p.encode([B, i, b, A.subarray(32)]);
      return { publicKey: i, secretKey: u };
    } finally {
      B !== void 0 && L(B), b !== void 0 && L(b), E && L(A);
    }
  }, getPublicKey: (m) => {
    let [E, A, B, b] = p.decode(m);
    return Uint8Array.from(A);
  }, encapsulate: (m, E) => {
    let A = E === void 0, B = A ? tt(a) : E, b;
    try {
      return K(m, f.publicKey, "publicKey"), K(B, a, "message"), x(m, "encapsulate"), b = o.create().update(B).update(s(m)).digest(), { cipherText: n.encrypt(m, B, b.subarray(32, 64)), sharedSecret: b.subarray(0, 32) };
    } finally {
      b !== void 0 && L(b.subarray(32)), A && L(B);
    }
  }, decapsulate: (m, E) => {
    K(E, p.bytesLen, "secretKey"), K(m, f.cipherText, "cipherText");
    let A = p.bytesLen - 96, B = A + 32, b = s(E.subarray(A / 2, B));
    if (!F(b, E.subarray(B, B + 32))) throw new Error("invalid secretKey: hash check failed");
    let [T, i, u, d] = p.decode(E), w = n.decrypt(m, T), l = o.create().update(w).update(u).digest(), y = l.subarray(0, 32), g = n.encrypt(i, w, l.subarray(32, 64)), O = F(m, g), h = r.create({ dkLen: 32 }).update(d).update(m).digest();
    return L(w, g, l.subarray(32), O ? h : y), O ? y : h;
  }, prepare: (m) => {
    K(m, f.publicKey, "publicKey"), x(m, "prepare");
    let E = dt(m), A = s(E), B = n.prepare(E);
    return Object.freeze({ publicKey: E, encapsulate: (b) => {
      let T = b === void 0, i = T ? tt(a) : b, u;
      try {
        return K(i, a, "message"), u = o.create().update(i).update(A).digest(), { cipherText: B.encrypt(i, u.subarray(32, 64)), sharedSecret: u.subarray(0, 32) };
      } finally {
        u !== void 0 && L(u.subarray(32)), T && L(i);
      }
    }, decapsulate: (b, T) => {
      K(T, p.bytesLen, "secretKey"), K(b, f.cipherText, "cipherText");
      let [i, u, d, w] = p.decode(T);
      if (!F(u, E) || !F(d, A)) throw new Error("ML-KEM.decapsulate: secretKey does not match prepared publicKey");
      let l = n.decrypt(b, i), y = o.create().update(l).update(A).digest(), g = y.subarray(0, 32), O = B.encrypt(l, y.subarray(32, 64)), h = F(b, O), j = r.create({ dkLen: 32 }).update(w).update(b).digest();
      return L(l, O, y.subarray(32), h ? j : g), h ? g : j;
    }, clean: B.clean });
  } });
}
function he(t2, e, n) {
  return W.create({ dkLen: t2 }).update(e).update(new Uint8Array([n])).digest();
}
var ge = { HASH256: Lt, HASH512: Ut, KDF: W, XOF: Nt, PRF: he };
var xe = (t2) => ye({ ...ge, ...t2 });
var we = xe(ie[768]);

// spaces/public/sdk/4.31.0/sealShare.js
var enc2 = new TextEncoder();
var b64 = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8)));
var unb642 = (s) => Uint8Array.from(atob(String(s || "")), (c) => c.charCodeAt(0));
var MLKEM_PUBLIC_BYTES = 1184;
var MLK = globalThis.__wbShareMlk = globalThis.__wbShareMlk || /* @__PURE__ */ new WeakMap();
function pairShareMlk(key, mlk) {
  const m = typeof mlk === "string" ? unb642(mlk) : mlk;
  if (key && m && m.length === MLKEM_PUBLIC_BYTES) MLK.set(key, m);
  return key;
}
var shareMlkFor = (key) => key && MLK.get(key) || null;
var sameMeasurement = (a, b) => {
  const ka = Object.keys(a || {}), kb = Object.keys(b || {});
  return ka.length > 0 && ka.length === kb.length && ka.every((k) => a[k] === b[k]);
};
var sameBytes = (a, b) => !!(a && b) && a.length === b.length && a.every((x, i) => x === b[i]);
var toBytes2 = (v2) => v2 instanceof Uint8Array ? v2 : v2 ? new Uint8Array(v2) : new Uint8Array(0);
async function shareMlkOf({ answer, doc, verify }) {
  let said = null;
  try {
    said = JSON.parse(new TextDecoder().decode(toBytes2(doc && doc.userData)));
  } catch {
    said = null;
  }
  const promised = !!(said && said.pq === "1");
  let mlk = null;
  try {
    if (answer && typeof answer.mlk === "string" && typeof answer.mlkDoc === "string" && typeof verify === "function") {
      const raw = unb642(answer.mlk);
      const d2 = raw.length === MLKEM_PUBLIC_BYTES ? await verify(unb642(answer.mlkDoc)) : null;
      if (d2 && sameMeasurement(doc.pcrs, d2.pcrs) && sameBytes(toBytes2(doc.userData), toBytes2(d2.userData))) {
        const spki = toBytes2(doc.publicKey);
        const want = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array([...enc2.encode("witbitz-mlkem-v1\0"), spki.length >> 8, spki.length & 255, ...spki, ...raw])));
        if (sameBytes(toBytes2(d2.publicKey), want)) mlk = raw;
      }
    }
  } catch {
    mlk = null;
  }
  if (!mlk && promised) throw new Error("the enclave promises a post-quantum key and none was attested");
  return mlk;
}
async function sealTo(enclaveKey, nonce, bundle) {
  const eph = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-384" }, true, ["deriveBits"]);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: enclaveKey }, eph.privateKey, 384));
  const epk = new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey));
  const mlk = shareMlkFor(enclaveKey);
  let key, kc = null;
  if (mlk) {
    const { cipherText, sharedSecret } = we.encapsulate(mlk);
    kc = cipherText;
    const both = new Uint8Array([...sharedSecret, ...shared]);
    sharedSecret.fill(0);
    const th = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array([...epk, ...kc])));
    const hk = await crypto.subtle.importKey("raw", both, "HKDF", false, ["deriveKey"]).finally(() => both.fill(0));
    key = await crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: nonce, info: new Uint8Array([...enc2.encode("witbitz-cc share v2|"), ...th]) }, hk, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  } else {
    const hk = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
    key = await crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: nonce, info: enc2.encode("witbitz-cc share v1") }, hk, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  }
  shared.fill(0);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct2 = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: nonce }, key, enc2.encode(JSON.stringify(bundle))));
  return { epk: b64(epk), iv: b64(iv), ct: b64(ct2), nonce: b64(nonce), ...kc ? { kc: b64(kc) } : {} };
}

// spaces/public/sdk/4.31.0/connDisp.js
var enc3 = new TextEncoder();
var dec = new TextDecoder();
var SALT = enc3.encode("witbitz-sentinel-display-v1");
var INFO = enc3.encode("sentinel-display");

// spaces/public/sdk/4.31.0/connections.js
var STANDING_SENTINEL_PCR0 = ["7585f342941f67b1cae51e0691922c6fb3dca8fd46a83695974a7d4a840cdd553b20197fbc992a839bdab8a03c91e1bc"];
var b642 = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8)));
var unb643 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
var ConnectionError = class extends Error {
  constructor(m, code = "") {
    super(m);
    this.code = code;
  }
};
var ACCEPTED_KEY = "space:sentinelAccepted";
var _follow = null;
var acceptedPcrs = () => {
  try {
    const a = JSON.parse(localStorage.getItem(ACCEPTED_KEY) || "[]");
    return Array.isArray(a) ? a.filter((x) => /^[0-9a-f]{96}$/.test(x)) : [];
  } catch {
    return [];
  }
};
var rememberPcr = (p) => {
  try {
    const a = acceptedPcrs();
    if (!a.includes(p)) localStorage.setItem(ACCEPTED_KEY, JSON.stringify([...a, p].slice(-4)));
  } catch {
  }
};
async function publishedSentinelPins(fetchImpl = (u, o) => fetch(u, o), url = "/sentinel-claim.json") {
  try {
    const r = await fetchImpl(url, { cache: "no-store" });
    if (!r.ok) return [];
    const c = await r.json();
    return Array.isArray(c && c.pcr0) ? c.pcr0.filter((x) => /^[0-9a-f]{96}$/.test(x)) : [];
  } catch {
    return [];
  }
}
async function verifyFollowing(verify, docBytes, { nonce, pins, follow, release = null, links = null }) {
  const f = follow || _follow;
  const following = f && pins === STANDING_SENTINEL_PCR0;
  const tryPins = (set) => verify(docBytes, { nonce, maxAgeMs: 12e4, expectedPCRs: { 0: set } });
  const known = following ? [.../* @__PURE__ */ new Set([...pins, ...acceptedPcrs()])] : pins;
  try {
    return await tryPins(pins);
  } catch (first) {
    if (!following || !/PCR0/i.test(String(first && first.message || first))) throw first;
    for (const p of known.filter((x) => !pins.includes(x))) {
      try {
        return await tryPins([p]);
      } catch {
      }
    }
    if (release) {
      let p = null;
      try {
        p = await sentinelPcrOfRelease(release, { links });
      } catch {
        p = null;
      }
      if (p && !known.includes(p)) {
        let doc = null;
        try {
          doc = await tryPins([p]);
        } catch {
          doc = null;
        }
        if (doc) {
          if (f.auto() || await f.ask(p)) {
            rememberPcr(p);
            return doc;
          }
          throw new ConnectionError("you did not accept the new Witbitz Sentinel build, so nothing was sent to it", "declined");
        }
      }
    }
    for (const p of (await publishedSentinelPins(f.fetch || void 0, f.claimUrl || void 0)).filter((x) => !known.includes(x))) {
      let doc = null;
      try {
        doc = await verify(docBytes, { nonce, maxAgeMs: 12e4, expectedPCRs: { 0: [p] } });
      } catch {
        continue;
      }
      if (f.auto() || await f.ask(p)) {
        rememberPcr(p);
        return doc;
      }
      throw new ConnectionError("you did not accept the new Witbitz Sentinel build, so nothing was sent to it", "declined");
    }
    throw first;
  }
}
async function attestStandingSentinel({ post, auth = {}, pins = STANDING_SENTINEL_PCR0, verify = verifyAttestation, follow = null }) {
  if (!Array.isArray(pins) || !pins.length) throw new ConnectionError("the standing Sentinel is not pinned in this build \u2014 nothing can be attached yet", "unpinned");
  const nonce = crypto.getRandomValues(new Uint8Array(32));
  const r = await post({ op: "sentinel", sentinel: { mode: "attest", nonce: b642(nonce) }, ...auth });
  if (!r || r.error || typeof r.doc !== "string") throw new ConnectionError(`the Sentinel could not be reached (${r && r.error || "no attestation"})`, r && r.error || "unreachable");
  let doc;
  try {
    doc = await verifyFollowing(verify, unb643(r.doc), { nonce, pins, follow, release: r.release && typeof r.release === "object" ? r.release : null, links: Array.isArray(r.links) ? r.links : null });
  } catch (e) {
    if (e instanceof ConnectionError) throw e;
    throw new ConnectionError(`the Sentinel is not running the published Witbitz image, so nothing was sent to it (${String(e && e.message || e).split("\n")[0]})`, "attestation");
  }
  let said = null;
  try {
    said = JSON.parse(new TextDecoder().decode(doc.userData || new Uint8Array(0)));
  } catch {
  }
  if (!said || said.role !== "sentinel") throw new ConnectionError("the attestation does not name a Sentinel, so nothing was sent to it", "attestation");
  const key = await crypto.subtle.importKey("spki", doc.publicKey, { name: "ECDH", namedCurve: "P-384" }, false, []);
  let mlk = null;
  try {
    mlk = await shareMlkOf({ answer: r, doc, verify: (bytes) => verify(bytes, { nonce, maxAgeMs: 12e4, expectedPCRs: { 0: [doc.pcrs[0]] } }) });
  } catch (e) {
    throw new ConnectionError(`the Sentinel did not show its post-quantum key, so nothing was sent to it (${String(e && e.message || e)})`, "attestation");
  }
  pairShareMlk(key, mlk);
  const hint = r.hint && typeof r.hint === "object" && !Array.isArray(r.hint) ? r.hint : null;
  return { nonce, key, spki: new Uint8Array(doc.publicKey), ...mlk ? { mlk: b642(mlk) } : {}, ...hint ? { hint } : {} };
}
var MCP_CURATED = CATALOG.filter((c) => c.url).map((c) => ({ label: c.name, url: c.url }));

// spaces/public/sdk/4.31.0/sdkRedact.js
var REDACTED = "[REDACTED]";
var INSPECT = /* @__PURE__ */ Symbol.for("nodejs.util.inspect.custom");
function hide(obj, names) {
  for (const n of names) {
    const d = Object.getOwnPropertyDescriptor(obj, n);
    Object.defineProperty(obj, n, { value: d ? d.value : void 0, writable: true, configurable: true, enumerable: false });
  }
  return obj;
}
function redacted(proto, summary) {
  Object.defineProperty(proto, "toJSON", { value: function toJSON() {
    return summary(this);
  }, writable: true, configurable: true });
  Object.defineProperty(proto, INSPECT, {
    value: function inspect(depth, options, nodeInspect) {
      const s = summary(this);
      const name = this && this.constructor && this.constructor.name || "Object";
      return typeof nodeInspect === "function" ? `${name} ${nodeInspect(s, options)}` : { [name]: s };
    },
    writable: true,
    configurable: true
  });
}

// spaces/public/sdk/4.31.0/witbitz-admin.js
var adminError = (code, message) => Object.assign(new Error(message), { code: String(code || "refused") });
var DEFAULT_ENDPOINT = "https://api.witbitz.chat/v1/space";
var ownerRetired = () => adminError("owner_rule_retired", "witbitz: the owner rule (rooms only your app may use) is retired \u2014 a web page cannot prove which app it is (sdk-changes.md, 4.0.0)");
var TenantOwner = class {
  constructor(admin) {
    this._a = admin;
  }
  async register() {
    throw ownerRetired();
  }
  async rotate() {
    throw ownerRetired();
  }
  async room() {
    throw ownerRetired();
  }
};
var WitbitzAdmin = class {
  /** RETIRED in 4.0.0 (the owner rule, above). */
  static async generateOwnerKey() {
    throw ownerRetired();
  }
  /** @param {object} opts { tenant, tenantKey, signingKey?, endpoint?, tenantEndpoint?, fetchImpl?, sentinel? } — `signingKey`: your
   *  tenant's Ed25519 PRIVATE key (a JWK, or its JSON string; WitbitzAdmin.generateSigningKey()), kept on your server. */
  constructor({ tenant = "", tenantKey = "", signingKey = null, endpoint = DEFAULT_ENDPOINT, tenantEndpoint, fetchImpl, sentinel } = {}) {
    this._endpoint = endpoint;
    this._tenant = tenant || "";
    this._tenantKey = tenantKey || "";
    this._signingKey = signingKey ? typeof signingKey === "string" ? JSON.parse(signingKey) : signingKey : null;
    this._tenantEndpointOverride = tenantEndpoint ? String(tenantEndpoint) : "";
    this._fetch = typeof fetchImpl === "function" ? fetchImpl : ((...a) => fetch(...a));
    this.owner = new TenantOwner(this);
    const ownPins = !!(sentinel && Array.isArray(sentinel.pins)), off = !!(sentinel && sentinel.follow === "off");
    this._sentinel = {
      pins: ownPins ? sentinel.pins : STANDING_SENTINEL_PCR0,
      ...sentinel && typeof sentinel.verify === "function" ? { verify: sentinel.verify } : {},
      follow: ownPins || off ? null : { auto: () => true, ask: async () => false, claimUrl: String(sentinel && sentinel.claimUrl || "https://witbitz-spaces.pages.dev/sentinel-claim.json"), fetch: (u, o) => this._fetch(u, o) }
    };
    this.origins = new TenantOrigins(this);
    this.app = new TenantApp(this);
    this.hosts = new DeclaredHosts(this);
    this.providers = new Providers(this);
    this.rooms = new TenantRooms(this);
    this.signing = new TenantSigning(this);
    this.customers = new TenantCustomers(this);
    this.billing = new TenantBilling(this);
    this.keys = new TenantKeys(this);
    hide(this, ["_tenantKey", "_signingKey", "_fetch"]);
  }
  /** The BUILDER's transport: the same endpoint with a tenant SECRET key, which the /v1 authorizer resolves to a
   *  tenant before this reaches any handler. Server-side only. */
  /**
   * ⛔ A BUILDER CALL MUST NOT GO TO THE SPACE ENDPOINT (2026-09-27, found by a builder whose key was fine all along).
   * `/v1/space` is deliberately KEYLESS — a Space authenticates by its own key-commitment — so no authorizer runs there
   * and an `authorization: Bearer wsk_…` header is never examined. Every builder op therefore answered 403
   * `tenant_required`, identically for a real key and a forged one, and the whole builder half was unreachable in
   * production while the refusal read like a bad secret. Builder ops belong on the AUTHENTICATED twin, where the
   * gateway checks the key and hands the handler a tenant it cannot have been told.
   */
  _tenantEndpoint() {
    if (this._tenantEndpointOverride) return this._tenantEndpointOverride;
    return this._endpoint.replace(/\/space(?=$|[?#])/, "/tenant-space");
  }
  /** A /v1/tenant REST route beside the tenant twin (`/v1/tenant-space` → `/v1/tenant` + path), called with the tenant
   *  key. Unlike the twin these answer the /v1 envelope — `{ data }` or `{ error: { code, message } }` — and a refusal
   *  is thrown with the server's own words, since they name exactly what was wrong. */
  async _tenantRest(method, path, body, { envelope = true, root = "/tenant", text = false } = {}) {
    const key = this._tenantKey;
    if (!key) throw adminError("no_tenant_key", "witbitz: this needs a tenant secret key (wsk_), or a restricted key (wrk_) with the capability \u2014 new WitbitzAdmin({ tenant, tenantKey }) ON YOUR SERVER, never in a page");
    const url = this._tenantEndpoint().replace(/\/tenant-space(?=$|[?#])/, root + path);
    const r = await this._fetch(url, { method, headers: { ...body ? { "content-type": "application/json" } : {}, authorization: `Bearer ${key}` }, ...body ? { body: JSON.stringify(body) } : {} });
    if (text && r && r.ok !== false) return r.text();
    let j = null;
    try {
      j = await r.json();
    } catch {
      j = null;
    }
    if (r && r.ok === false) {
      const err = j && j.error ? typeof j.error === "object" ? j.error : { code: String(j.error), message: j.message || String(j.error) } : null;
      const auth = !err && (r.status === 401 || r.status === 403);
      const e = new Error(auth ? `witbitz: the tenant key was not accepted at ${url} (HTTP ${r.status}) \u2014 check the key with verifyTenantKey()` : `witbitz: ${url} refused: ${err && err.message || "HTTP " + r.status}`);
      e.code = auth ? "tenant_key_rejected" : err && err.code || "http_" + r.status;
      e.status = r.status;
      throw e;
    }
    if (!j || typeof j !== "object" || envelope && !j.data) {
      const e = new Error(`witbitz: ${url} did not answer with data`);
      e.code = "bad_response";
      throw e;
    }
    return envelope ? j.data : j;
  }
  _tenantPost() {
    const key = this._tenantKey;
    if (!key) throw adminError("no_tenant_key", "witbitz: this needs a tenant secret key \u2014 new WitbitzAdmin({ tenant, tenantKey }) ON YOUR SERVER, never in a page");
    const url = this._tenantEndpoint();
    return async (body) => {
      if (this._signingKey && body && body.op === "sentinel" && body.sentinel && body.sentinel.mode !== "whoami") body = await this._signed(body);
      const r = await this._fetch(url, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
      if (r && r.ok === false) {
        const auth = r.status === 401 || r.status === 403;
        let reason = null;
        if (!auth) {
          try {
            const b = await r.json();
            reason = b && (b.error || b.message) ? b : null;
          } catch {
            reason = null;
          }
        }
        const said = reason && reason.error ? `: ${reason.error}${reason.reason ? " \u2014 " + reason.reason : ""}` : "";
        const timedOut = (r.status === 503 || r.status === 504) && !(reason && reason.error);
        const e = new Error(auth ? `witbitz: the tenant key was not accepted at ${url} (HTTP ${r.status}). The enclave was never reached \u2014 check the key with verifyTenantKey()` : timedOut ? `witbitz: ${url} answered HTTP ${r.status} \u2014 the request ran past the gateway's 30 s limit; it may still have finished. Call again: the operation is safe to repeat` : `witbitz: ${url} answered HTTP ${r.status}${said}`);
        e.code = auth ? "tenant_key_rejected" : timedOut ? "gateway_timeout" : reason && reason.error || "http_" + r.status;
        e.status = r.status;
        if (reason) e.body = reason;
        throw e;
      }
      try {
        return await r.json();
      } catch {
        const e = new Error(`witbitz: ${url} did not answer with JSON`);
        e.code = "bad_response";
        throw e;
      }
    };
  }
  /** Is this tenant key good, and whose is it? → `{ ok: true, tenant }` or `{ ok: false, reason }`.
   *
   *  It exists because there was no way to ask (a builder, 2026-09-27: *"I am not 100% sure the secret I saved was the
   *  right one, but currently I can't even check that"*). Reaching the answer at all is the proof: the gateway refuses a
   *  key it does not recognise before this ever runs. Costs nothing — no enclave round trip, and it works on a
   *  deployment with no standing Sentinel, which is exactly when someone is setting one up. */
  /** The tenant's own signature over one request: Ed25519 over "witbitz-tenant-op v1\n<tenant>\n<ts>\n<nonce>\n<hex sha256(req)>", where
   *  <tenant> is the name the gateway knows this tenant key by (asked once, `whoami`) and <req> the exact JSON sent. */
  async _signed(body) {
    if (!this._signedTenant) {
      const v2 = await this.verifyTenantKey();
      if (!v2.ok) throw adminError("tenant_key_rejected", "witbitz: could not sign \u2014 " + v2.reason);
      this._signedTenant = v2.tenant;
    }
    const req = JSON.stringify(body.sentinel), ts = String(Date.now());
    const nonce = b64u(globalThis.crypto.getRandomValues(new Uint8Array(16)));
    const h = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(req)));
    const msg = `witbitz-tenant-op v1
${this._signedTenant}
${ts}
${nonce}
${Array.from(h, (b) => b.toString(16).padStart(2, "0")).join("")}`;
    const key = await globalThis.crypto.subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", d: this._signingKey.d, x: this._signingKey.x }, { name: "Ed25519" }, false, ["sign"]);
    const sig = new Uint8Array(await globalThis.crypto.subtle.sign({ name: "Ed25519" }, key, new TextEncoder().encode(msg)));
    return { ...body, sentinel: JSON.parse(req), tsig: { ts, nonce, sig: b64u(sig), req } };
  }
  /** A new tenant signing key: `{ privateKey }` (a JWK — keep it on your server, as you keep the tenant key) and `{ publicKey }`
   *  (raw Ed25519, base64url — what `admin.signing.register()` files). */
  static async generateSigningKey() {
    const k = await globalThis.crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    const jwk = await globalThis.crypto.subtle.exportKey("jwk", k.privateKey);
    return { privateKey: { kty: "OKP", crv: "Ed25519", d: jwk.d, x: jwk.x }, publicKey: jwk.x };
  }
  async verifyTenantKey() {
    const post = this._tenantPost();
    let r;
    try {
      r = await post({ op: "sentinel", sentinel: { mode: "whoami" } });
    } catch (e) {
      return { ok: false, reason: String(e && e.message || e), code: e && e.code || "" };
    }
    if (r && r.ok && r.tenant) return { ok: true, tenant: String(r.tenant) };
    const reason = r && (r.reason || r.message || r.error) || "no answer";
    return { ok: false, reason: String(reason) };
  }
};
redacted(WitbitzAdmin.prototype, (a) => ({ tenant: a._tenant || null, tenantKey: a._tenantKey ? REDACTED : null, ...a._signingKey ? { signingKey: REDACTED } : {} }));
var b64u = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
var TenantSigning = class {
  constructor(admin) {
    this._a = admin;
    hide(this, ["_a"]);
  }
  /** Which signing key the Sentinel holds for this tenant: `{ registered, key }`. Watch it — removing the record from the store is
   *  the one change someone with access to the Sentinel's storage could make (it cannot be forged, only deleted). */
  async status() {
    const r = await this._a._tenantPost()({ op: "sentinel", sentinel: { mode: "tenantkeyget" } });
    if (!r || r.error) throw adminError("refused", "witbitz: the signing key could not be read" + (r && r.error ? ": " + r.error : ""));
    return { registered: !!r.key, key: r.key || null, origins: Array.isArray(r.origins) ? r.origins : null };
  }
  /** File your SIGNED list of origins with the Sentinel (default: the list you declared — origins.list()). Once filed, a page
   *  that names your tenant there must be one of these; Witbitz's own app may name you only if you list one of its origins.
   *  Needs a registered signing key. Replaces the list held. */
  async publishOrigins(origins) {
    const list = Array.isArray(origins) ? origins.map(String) : await this._a.origins.list();
    if (!this._a._signingKey) throw adminError("no_signing_key", "witbitz: publishOrigins signs the list \u2014 new WitbitzAdmin({ \u2026, signingKey })");
    const r = await this._a._tenantPost()({ op: "sentinel", sentinel: { mode: "tenantorigins", origins: list } });
    if (!r || !r.ok) throw adminError(r && r.error && String(r.error).split(":")[0] || "refused", "witbitz: the origin list was not filed" + (r && r.error ? ": " + r.error : ""));
    return { ok: true, origins: r.origins || list };
  }
  /** File the public half of `publicKey` (default: this client's own signing key). Signed by this client's key when it has one. */
  async register(publicKey) {
    const key = String(publicKey || this._a._signingKey && this._a._signingKey.x || "");
    if (!/^[A-Za-z0-9_-]{43}$/.test(key)) throw adminError("invalid_argument", "witbitz: signing.register needs a raw Ed25519 public key (base64url) \u2014 or a client made with { signingKey }");
    const r = await this._a._tenantPost()({ op: "sentinel", sentinel: { mode: "tenantkey", key } });
    if (!r || !r.ok) throw adminError(r && r.error && String(r.error).split(":")[0] || "refused", "witbitz: the signing key was not registered" + (r && r.error ? ": " + r.error : ""));
    return { ok: true, key };
  }
};
var Providers = class {
  constructor(wb) {
    this._wb = wb;
  }
  /** Attach your OAuth app once. The client secret is sealed to the attested enclave and is gone from your process
   *  when this returns. `kind` is one the enclave knows ('google', or 'microsoft' — Microsoft 365 through Graph, whose `scopes`
   *  must include offline_access); the consent URL and every host come from there,
   *  not from you, so no provider can point your users at an unmeasured screen. → { id, kind } */
  async attach({ kind = "google", clientId, clientSecret, redirectUri, scopes, label, tenant } = {}) {
    const wb = this._wb;
    const t2 = String(tenant || wb._tenant || "");
    if (!t2) throw adminError("invalid_argument", "witbitz: which tenant? pass new WitbitzAdmin({ tenant, tenantKey }) \u2014 the key proves it, the id names it");
    if (!clientId || !clientSecret) throw adminError("invalid_argument", "witbitz: a provider needs your OAuth clientId and clientSecret");
    if (!/^https:\/\//.test(String(redirectUri || ""))) throw adminError("invalid_argument", "witbitz: redirectUri must be the https callback you registered with the provider");
    if (!Array.isArray(scopes) || !scopes.length) throw adminError("invalid_argument", "witbitz: name at least one scope your users will be asked for");
    const post = wb._tenantPost();
    const { nonce, key } = await attestStandingSentinel({ post, auth: {}, pins: wb._sentinel.pins, verify: wb._sentinel.verify, follow: wb._sentinel.follow });
    const id = "prov_" + randomId(12);
    const sealed = await sealTo(key, nonce, { id, tenant: t2, kind, clientId, clientSecret: String(clientSecret), redirectUri, scopes: scopes.map(String), label: String(label || "") });
    const r = await post({ op: "sentinel", sentinel: { mode: "provgrant", sealed } });
    if (!r || r.error || !r.ok) throw adminError(r && r.error || "refused", `witbitz: the provider was refused (${r && (r.error || r.reason) || "no answer"})`);
    return { id, kind, tenant: t2 };
  }
  /** A REGISTERED MCP CLIENT: for an MCP server whose sign-in does not let apps register themselves (GitHub, Asana, Box…),
   *  the OAuth app you registered with that sign-in's `issuer` (as its metadata names it, e.g. https://github.com/login/oauth),
   *  and the exact https callback addresses you registered (your page's `/mcp-callback`). Today only the Spaces app signs
   *  in to MCP servers, with the apps filed under its own tenant; one filed under yours is kept for when the SDK does
   *  (connections.md). The secret (if the issuer gave one) is sealed to the attested enclave. `scopes`: the scopes your app was
   *  approved for (a string or an array) — a sign-in with it asks for exactly those, not the server's whole list (Google's
   *  Calendar server lists twelve). → { id, kind: 'mcp' } */
  async attachMcp({ issuer, clientId, clientSecret = "", redirectUris, label, tenant, webhookSecret = "", scopes = "" } = {}) {
    const wb = this._wb;
    const t2 = String(tenant || wb._tenant || "");
    if (!t2) throw adminError("invalid_argument", "witbitz: which tenant? pass new WitbitzAdmin({ tenant, tenantKey }) \u2014 the key proves it, the id names it");
    if (!/^https:\/\//.test(String(issuer || ""))) throw adminError("invalid_argument", "witbitz: issuer must be the https sign-in issuer, like https://github.com/login/oauth");
    if (!clientId) throw adminError("invalid_argument", "witbitz: a registered MCP client needs the clientId the issuer gave you");
    if (!Array.isArray(redirectUris) || !redirectUris.length || !redirectUris.every((u) => /^https:\/\//.test(String(u)))) throw adminError("invalid_argument", "witbitz: redirectUris \u2014 the https callback addresses you registered with the issuer");
    const scopeList = (Array.isArray(scopes) ? scopes.map(String) : String(scopes || "").split(/\s+/)).filter(Boolean);
    if (scopeList.length > 30 || !scopeList.every((x) => /^[\x21\x23-\x5b\x5d-\x7e]{1,200}$/.test(x))) throw adminError("invalid_argument", "witbitz: scopes \u2014 the scope names your app was approved for");
    if (webhookSecret && String(webhookSecret).length < 8) throw adminError("invalid_argument", "witbitz: webhookSecret \u2014 the secret the service signs its notices with (Zoom: the app's Secret Token)");
    const post = wb._tenantPost();
    const { nonce, key } = await attestStandingSentinel({ post, auth: {}, pins: wb._sentinel.pins, verify: wb._sentinel.verify, follow: wb._sentinel.follow });
    const id = "prov_" + randomId(12);
    const sealed = await sealTo(key, nonce, { id, tenant: t2, kind: "mcp", issuer: String(issuer), clientId: String(clientId), clientSecret: String(clientSecret || ""), redirectUris: redirectUris.map(String), label: String(label || ""), ...webhookSecret ? { webhookSecret: String(webhookSecret) } : {}, ...scopeList.length ? { scopes: scopeList.join(" ") } : {} });
    const r = await post({ op: "sentinel", sentinel: { mode: "provgrant", sealed } });
    if (!r || r.error || !r.ok) throw adminError(r && r.error || "refused", `witbitz: the MCP client was refused (${r && (r.error || r.reason) || "no answer"})`);
    return { id, kind: "mcp", tenant: t2 };
  }
  /** Your tenant's providers — never a client secret. */
  async list() {
    const r = await this._wb._tenantPost()({ op: "sentinel", sentinel: { mode: "provlist" } });
    if (!r || r.error) throw adminError(r && r.error || "refused", `witbitz: could not list providers (${r && r.error || "no answer"})`);
    return Array.isArray(r.providers) ? r.providers : [];
  }
  /** Remove an OAuth app. Every connection your users made under it dies at once. → { revoked, connections } */
  async revoke(id) {
    const r = await this._wb._tenantPost()({ op: "sentinel", sentinel: { mode: "provrevoke", id: String(id || "") } });
    if (!r || r.error) throw adminError(r && r.error || "refused", `witbitz: could not revoke (${r && r.error || "no answer"})`);
    return { revoked: Number(r.revoked) || 0, connections: Number(r.connections) || 0 };
  }
};
var randomId = (n) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(n)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
var TenantRooms = class {
  constructor(wb) {
    this._wb = wb;
  }
  /** Delete ONE room. Afterwards it answers 410 to everyone, at once, whichever retention you choose:
   *    retain: 'none'     (default) every stored version of everything is deleted now — sealed messages, files, the
   *                       confidential tier's copies. Irreversible.
   *    retain: 'backups'  the current copies are deleted now; old versions expire within 35 days (recoverable only by
   *                       Witbitz operators, by hand, until then).
   *    retain: 'grace'    nothing is deleted yet; `rooms.restore(room)` undoes it for `graceDays` (1–90, default 30),
   *                       then it is purged as `after` says ('none' default, or 'backups').
   *  Only for a room no one else uses — a shared room belongs to its other members too, and the server cannot tell
   *  (membership is sealed), so that is yours to decide.
   *  → none/backups: { deleted:true, room, retain, versions, bytes, turnWasRunning, backupsUntil? }
   *  → grace:        { deleted:false, held:true, room, purgeAt, after }
   *  When `turnWasRunning`, a reply being written may land a moment later: call delete again after a few minutes.
   *  Throws if anything could not be removed (code 'partial') — never a half-done delete reported as done. */
  async delete(room, { retain, graceDays, after } = {}) {
    if (typeof room !== "string" || !/^(?:sp|tmp)-[0-9a-z-]{1,48}$/.test(room)) throw adminError("invalid_argument", 'witbitz: rooms.delete takes a room id, e.g. "sp-\u2026"');
    const body = { confirm: room, ...retain ? { retain } : {}, ...graceDays !== void 0 ? { graceDays } : {}, ...after ? { after } : {} };
    const r = await this._wb._tenantRest("DELETE", "/rooms/" + encodeURIComponent(room), body, { envelope: false });
    if (r.held) return { deleted: false, held: true, room: r.room, purgeAt: Number(r.purgeAt) || 0, after: r.after || "none" };
    if (!r.deleted) {
      const e = new Error(`witbitz: room ${room} was only partly deleted \u2014 call delete again`);
      e.code = "partial";
      e.result = r;
      throw e;
    }
    return { deleted: true, room: r.room, retain: r.retain || "none", versions: Number(r.versions) || 0, bytes: Number(r.bytes) || 0, turnWasRunning: !!r.turnWasRunning, ...r.backupsUntil ? { backupsUntil: Number(r.backupsUntil) } : {} };
  }
  /** Your rooms, a page at a time: `{ rooms: [{ room, createdAt, lastUsedAt, kind, split, gated, held }], next }`.
   *  `createdAt` / `lastUsedAt` are ISO times or null (`lastUsedAt` is when a member last opened, wrote or prompted in it;
   *  recorded since 2026-10-07). `held` is `{ purgeAt }` for a room pending deletion. Pass `next` back as `cursor`. */
  async list({ cursor, limit } = {}) {
    const q2 = new URLSearchParams({ list: "1", ...cursor ? { cursor } : {}, ...limit ? { limit: String(limit) } : {} });
    const r = await this._wb._tenantRest("GET", "?" + q2.toString(), null, { envelope: false, root: "/tenant/rooms" });
    return { rooms: Array.isArray(r.rooms) ? r.rooms : [], next: r.next || null };
  }
  /** THE IDLE RULE: rooms no member used for `days` (30–3650) are held for 30 days — gone at once, restorable with
   *  `rooms.restore(room)` — then deleted, by a daily run. `null` turns it off. A room with no recorded use counts from
   *  2026-10-07. At most 100 of your rooms are held per day. → { idleRoomDays } */
  async idleDeletion(days) {
    if (days !== null && !(Number.isInteger(days) && days >= 30 && days <= 3650)) throw adminError("invalid_argument", "witbitz: rooms.idleDeletion(days) \u2014 a whole number of days from 30 to 3650, or null to turn it off");
    const d = await this._wb._tenantRest("PUT", "/webhooks", { idleRoomDays: days });
    return { idleRoomDays: d && d.tenant ? d.tenant.idle_room_days ?? null : days };
  }
  /** Undo a `retain: 'grace'` delete before its window ends. → { restored:true, room }. A room deleted with 'none' or
   *  'backups', or whose window has ended, cannot come back (code 'purged' / 'grace_ended'). */
  async restore(room) {
    if (typeof room !== "string" || !/^(?:sp|tmp)-[0-9a-z-]{1,48}$/.test(room)) throw adminError("invalid_argument", 'witbitz: rooms.restore takes a room id, e.g. "sp-\u2026"');
    const r = await this._wb._tenantRest("POST", "/rooms/" + encodeURIComponent(room) + "/restore", {}, { envelope: false });
    return { restored: !!r.restored, room: r.room };
  }
};
var USER_ID = /^u_[a-z0-9]{24}$/;
var userIdOf = (id, what) => {
  if (typeof id !== "string" || !USER_ID.test(id)) throw adminError("invalid_argument", `witbitz: ${what} takes a user id, e.g. "u_\u2026" (from users.create)`);
  return id;
};
var TenantKeys = class {
  constructor(wb) {
    this._wb = wb;
  }
  /** → [{ keyId, type, label, createdAt, revoked, display, scopes?, expiresAt?, maxCustomerCapUsd? }] — never a key */
  async list() {
    return await this._wb._tenantRest("GET", "/keys");
  }
  /** → { key, keyId, type, scopes?, maxCustomerCapUsd?, expiresAt? } — `key` is shown ONCE: store it now.
   *  @param {object} opts { type: 'restricted' | 'secret' | 'publishable', label?, scopes?, expiresAt?, maxCustomerCapUsd? } */
  async create({ type = "restricted", label, scopes, expiresAt, maxCustomerCapUsd } = {}) {
    const d = await this._wb._tenantRest("POST", "/keys", { type, ...label ? { label } : {}, ...scopes ? { scopes } : {}, ...expiresAt != null ? { expiresAt } : {}, ...maxCustomerCapUsd != null ? { maxCustomerCapUsd } : {} });
    return { key: d.key, keyId: d.key_id, type: d.type, ...d.type === "restricted" ? { scopes: d.scopes || [], maxCustomerCapUsd: d.max_customer_cap_usd ?? null, expiresAt: d.expires_at ?? null } : {} };
  }
  /** Revoke a key — refused from then on. → { revoked: true, keyId } */
  async revoke(keyId) {
    if (!/^k_[0-9A-Za-z]{1,40}$/.test(String(keyId || ""))) throw adminError("invalid_argument", "witbitz: keys.revoke(keyId) \u2014 the keyId from keys.list()");
    await this._wb._tenantRest("DELETE", "/keys/" + encodeURIComponent(keyId), null, { envelope: false, text: true });
    return { revoked: true, keyId };
  }
};
var TenantCustomers = class {
  constructor(wb) {
    this._wb = wb;
  }
  /** `userRef` — YOUR label for the user (1–120 chars; shown to you in billing, never to the provider). `capMonthlyUsd`
   *  — a hard monthly stop (default 25). → { userId, userRef, capMonthlyUsd, createdAt, revoked } */
  async create({ userRef, capMonthlyUsd } = {}) {
    const d = await this._wb._tenantRest("POST", "/users", { userRef, ...capMonthlyUsd !== void 0 ? { capMonthlyUsd } : {} });
    return d.user;
  }
  /** Every user you created, oldest first — nothing secret. */
  async list() {
    return await this._wb._tenantRest("GET", "/users");
  }
  /** Change a user's monthly cap — a plan upgrade or a cancellation. The provider's limit moves first; the user, their key
   *  and their history stay the same. A revoked user cannot be changed. → the user, as `create` returns it. */
  async update(userId, { capMonthlyUsd } = {}) {
    const d = await this._wb._tenantRest("PATCH", "/users/" + userIdOf(userId, "users.update"), { capMonthlyUsd });
    return d.user;
  }
  /** Revoke: the user's provider key is deleted and their tokens stop working. Spend up to now is still billed. */
  async revoke(userId) {
    await this._wb._tenantRest("DELETE", "/users/" + userIdOf(userId, "users.revoke"), null, { envelope: false, text: true });
    return { revoked: true, userId };
  }
  /** ERASE A USER WHO IS GONE (https://witbitz.chat/docs/sdk-builder.md#user-erasure): the Spaces this person created in YOUR app that nobody else used are
   *  deleted — every message, file and stored version. Shared Spaces stay (what they wrote is part of the others'
   *  conversation); Spaces they only joined are not theirs to delete. Works from the list the person's own devices filed,
   *  sealed, with Witbitz's attested enclave for your app; you never see it. Run it again after a partial result
   *  (`failed` > 0 or `incomplete`) — nothing is lost. Pair it with `revoke(userId)` for their billing.
   *  → { filed, rooms, deleted, shared, notTheirs, failed, cleared } */
  async erase({ email } = {}) {
    if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) throw adminError("invalid_argument", "witbitz: users.erase takes { email } \u2014 the address the person signed in to your app with");
    const r = await this._wb._tenantPost()({ op: "sentinel", sentinel: { mode: "eraseuser", email: email.trim() } });
    if (!r || r.error || r.ok === false) throw adminError(r && r.error || "refused", `witbitz: the erase was refused (${r && (r.error || r.reason) || "no answer"})`);
    return r;
  }
  /** A token for this user's page, valid `ttlSec` (60–3600, default 900). → { token, expiresAt } (unix seconds).
   *  Mint it when the user signs in and again before `expiresAt`; never store it server-side longer than that. */
  async token(userId, { ttlSec } = {}) {
    return await this._wb._tenantRest("POST", "/users/" + userIdOf(userId, "users.token") + "/token", ttlSec !== void 0 ? { ttlSec } : {});
  }
};
var TenantBilling = class {
  constructor(wb) {
    this._wb = wb;
  }
  /** → { tenant, rate, month, storage, days, users, userDays, at } — amounts in microdollars (1e-6 USD). */
  async get() {
    return await this._wb._tenantRest("GET", "", null, { root: "/billing", envelope: false });
  }
  /** REQUIRE A USER TOKEN on every op that spends (a turn, a title, an approval, an import) in your rooms. With it on, such
   *  an op that arrives WITHOUT a user token is refused (`user_token_required`) instead of billed to you — so your
   *  per-user caps cannot be bypassed by a page that simply sends none. Reads never need one. Takes effect within about a
   *  minute. → { requireUserToken } as stored. */
  async requireUserToken(on = true) {
    if (typeof on !== "boolean") throw adminError("invalid_argument", "witbitz: billing.requireUserToken takes true or false");
    const d = await this._wb._tenantRest("PUT", "/webhooks", { requireUserToken: on });
    return { requireUserToken: !!(d && d.tenant && d.tenant.require_user_token) };
  }
  /** LIMIT VISITORS (docs/visitor-limits.md): how many questions a day (UTC) people who are NOT signed in — no user token —
   *  may ask in your rooms: at most `perNetwork` from one network, at most `total` from all of them. Over either, the
   *  question is refused before anything is spent (`429 visitor_limit`, with `scope` and a sentence to show). `null` turns
   *  it off (every question bills to you, as without it). A question with a user token is its user's, under their own cap.
   *  Takes effect within about a minute. → { visitorLimit } as stored. */
  async visitorLimit(limit) {
    const ok = limit === null || limit && typeof limit === "object" && !Array.isArray(limit) && Object.keys(limit).every((k) => k === "perNetwork" || k === "total") && Number.isInteger(limit.perNetwork) && Number.isInteger(limit.total) && limit.perNetwork >= 1 && limit.perNetwork <= limit.total && limit.total <= 1e7;
    if (!ok) throw adminError("invalid_argument", "witbitz: billing.visitorLimit takes { perNetwork, total } \u2014 whole numbers of questions a day, 1 \u2264 perNetwork \u2264 total \u2264 10000000 \u2014 or null to turn it off");
    const d = await this._wb._tenantRest("PUT", "/webhooks", { visitorLimit: limit === null ? null : { perNetwork: limit.perNetwork, total: limit.total } });
    const vl = d && d.tenant ? d.tenant.visitor_limit : null;
    return { visitorLimit: vl && typeof vl === "object" ? { perNetwork: vl.perNetwork, total: vl.total } : null };
  }
  /** The same as CSV text: one line per day, or with `{ byUser: true }` one line per user per day. */
  async csv({ byUser = false } = {}) {
    return await this._wb._tenantRest("GET", "?format=csv" + (byUser ? "&by=user" : ""), null, { root: "/billing", text: true });
  }
  /** YOUR PREPAID BALANCE (docs/tenant-prepaid.md), or null when your app is not on prepaid billing.
   *  → { balanceMicros, paused: null | 'out_of_credit', lowWarned, earlyAccess, canBuy, packs: [{ pack, dollars, credit }], history: [{ at, kind, micros, orderId? }] }
   *  (`canBuy`: buying credit is open to your app now — while it is in testing, only to the apps in the test).
   *  While `paused`, every op that spends in your rooms is refused (`402 tenant_out_of_credit`) until you add credit. */
  async balance() {
    const v2 = await this.get();
    return v2 && v2.prepaid || null;
  }
  /** ADD CREDIT: a payment page for one pack — 'pack25' | 'pack100' | 'pack500' — bound to your app. Open its `url` in a browser
   *  (Lemon Squeezy takes the payment and the tax); the credit lands within a minute of paying, and lifts a pause at once.
   *  `redirectUrl` (https): where the payer returns. Needs your SECRET key. → { url, pack, dollars, testMode }
   *  Refused with `payments_not_open` (buying is not open yet), `not_prepaid` (your app is not on prepaid billing), `not_a_tester`
   *  (buying is in testing, not open to your app), `checkout_unavailable` (the payment page could not be made — try again). */
  async topUp(pack, { redirectUrl } = {}) {
    if (!["pack25", "pack100", "pack500"].includes(pack)) throw adminError("invalid_argument", "witbitz: billing.topUp takes 'pack25', 'pack100' or 'pack500'");
    if (redirectUrl != null && !/^https:\/\/\S{1,300}$/.test(String(redirectUrl))) throw adminError("invalid_argument", "witbitz: billing.topUp redirectUrl must be an https address");
    return await this._wb._tenantRest("POST", "/billing/checkout", { pack, ...redirectUrl ? { redirectUrl } : {} });
  }
};
var TenantApp = class {
  constructor(wb) {
    this._wb = wb;
  }
  /** → { name } as stored. Refused with the reason when the name breaks the rule. */
  async rename(name) {
    if (typeof name !== "string" || !name.trim()) throw adminError("invalid_argument", "witbitz: app.rename takes your app's name, e.g. 'Keepwarden'");
    const d = await this._wb._tenantRest("PUT", "/webhooks", { name });
    return { name: d && d.tenant && d.tenant.name || "" };
  }
  /** The name your app is registered with now. */
  async name() {
    const d = await this._wb._tenantRest("GET", "");
    return d && typeof d.name === "string" ? d.name : "";
  }
};
var TenantOrigins = class {
  constructor(wb) {
    this._wb = wb;
  }
  /** Declare the whole list. Declaring REPLACES what you had — keep the origins you still use.
   *  → { origins, unproven } — origins as stored (lower-cased, trailing slash removed, de-duplicated); unproven = the ones
   *  whose host does not yet say it is yours, each with how to prove it ({ origin, how }). An unproven origin works; only
   *  a proven one puts your app's name in a sign-in mail. Declare again once the file or record is in place. */
  async declare(origins) {
    if (!Array.isArray(origins)) throw adminError("invalid_argument", 'witbitz: origins.declare takes an array, e.g. ["https://app.example.com"]');
    const d = await this._wb._tenantRest("PUT", "/webhooks", { origins: origins.map(String) });
    const out = { origins: Array.isArray(d.tenant && d.tenant.origins) ? d.tenant.origins : [], unproven: Array.isArray(d.origins_unproven) ? d.origins_unproven : [] };
    if (this._wb._signingKey) out.signed = (await this._wb.signing.publishOrigins(out.origins)).origins;
    return out;
  }
  /** The origins this tenant declares now. */
  async list() {
    const d = await this._wb._tenantRest("GET", "");
    return Array.isArray(d.origins) ? d.origins : [];
  }
};
var DeclaredHosts = class {
  constructor(wb) {
    this._wb = wb;
  }
  /** Declare the whole list. Declaring REPLACES what you had, so removing a host is declaring without it.
   *  → { hosts } as the enclave normalised them (lower-cased, scheme and path stripped, de-duplicated). */
  async declare(hosts) {
    if (!Array.isArray(hosts)) throw adminError("invalid_argument", 'witbitz: declare takes an array of bare domains, e.g. ["api.todoist.com"]');
    const r = await this._wb._tenantPost()({ op: "sentinel", sentinel: { mode: "hostdeclare", hosts: hosts.map(String) } });
    if (!r || r.error || !r.ok) throw adminError(r && r.error || "refused", `witbitz: the hosts were refused (${r && (r.error || r.reason) || "no answer"})`);
    return { hosts: Array.isArray(r.hosts) ? r.hosts : [] };
  }
  /** What this tenant currently vouches for. */
  async list() {
    const r = await this._wb._tenantPost()({ op: "sentinel", sentinel: { mode: "hostlist" } });
    if (!r || r.error) throw adminError(r && r.error || "refused", `witbitz: could not list hosts (${r && r.error || "no answer"})`);
    return Array.isArray(r.hosts) ? r.hosts : [];
  }
};
export {
  DEFAULT_ENDPOINT,
  TenantCustomers as TenantUsers,
  WitbitzAdmin
};
