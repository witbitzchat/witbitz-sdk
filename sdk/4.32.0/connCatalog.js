// connCatalog.js — the services Connections offers (the owner, 2026-10-14: Grok Bot's connector catalog; "We should just take it?").
// Every address passed the Sentinel's own MCP sign-in steps (infra/cloud-computer/sentinel/mcpAuth.mjs: discover → self-register
// → consent page; tools/conn-catalog/probe.mjs) or answers without a sign-in. Entries marked `src: 'cursor'` take their address,
// description and logo from github.com/cursor/plugins third_party/* (MIT, © 2026 Cursor — see icons/services/NOTICE).
// Five long descriptions are shortened to one line (Trello, Plaud, beehiiv, PostHog, TinyFish). The rest are ours; their marks are in serviceIcons.js (Simple Icons, CC0) or a letter tile.
import { FILE_SCOPE } from './googleFiles.js' // Google Docs, Sheets, Slides: only the files a person chooses

// Witbitz's Google Calendar app as filed with the Sentinel (tools/file-oauth-provider.mjs) — '' until filed (the row stays hidden)
export const GCAL_PROVIDER = 'prov_XE5FdiPdAx881HKs'
// Witbitz's Microsoft 365 app (Microsoft Entra; tools/file-oauth-provider.mjs KIND=microsoft) — '' until filed (the row stays hidden)
export const MS365_PROVIDER = 'prov_xouD22d6G3lFx5Y9'
// …and its second provider, for WORK AND SCHOOL accounts (the owner, 2026-12-20: "Yes"): the same Entra app (multi-tenant), filed again
// with the Teams and SharePoint scopes — offline_access User.Read Chat.ReadWrite Team.ReadBasic.All Channel.ReadBasic.All
// ChannelMessage.Send ChannelMessage.Read.All Sites.Read.All (channel reading added 2026-12-20, the owner: "Ok"). Personal Microsoft accounts cannot have these; in a company on Microsoft's default consent policy an
// IT admin approves Witbitz once (Teams chats need it, and Sites.Read.All is never a user's to give) — the rows offer that admin's link.
export const MS365_WORK_PROVIDER = 'prov_199sKiTF18vDKjDv'
/** Both Microsoft sign-ins: the Android shell opens Microsoft's consent for either the same way (connectionsSheet.js oauthOpener). */
export const MS365_PROVIDERS = [MS365_PROVIDER, MS365_WORK_PROVIDER].filter(Boolean)
// THE ADMIN'S APPROVAL, FOR THE WHOLE ORGANIZATION: Microsoft's v2 admin-consent address for Witbitz's Entra app and both providers'
// Graph scopes (offline_access is not a Graph permission; reading a channel's messages, ChannelMessage.Read.All, is an admin-only permission — in the link like the rest). It
// comes back to the broker's /mcp-callback (registered on the app) with state "admin", where mcp-callback.html says how it went.
const MS_APP_CLIENT_ID = 'bcd96d8c-ef33-4234-8936-5bf1d76e2969'
// ONE APPROVAL FOR EVERY MICROSOFT ROW (the owner, 2026-12-20: "yes"): the work sign-in's scopes, then Microsoft 365's (Outlook mail and
// calendar, OneDrive) — in a company on the default policy those need the admin too. The order stays as it is.
export const MS365_WORK_GRAPH_SCOPES = ['User.Read', 'Chat.ReadWrite', 'Team.ReadBasic.All', 'Channel.ReadBasic.All', 'ChannelMessage.Send', 'ChannelMessage.Read.All', 'Sites.Read.All']
export const MS365_GRAPH_SCOPES = ['Mail.ReadWrite', 'Mail.Send', 'Calendars.ReadWrite', 'Files.ReadWrite']
export const MS_ADMIN_SCOPES = [...MS365_WORK_GRAPH_SCOPES, ...MS365_GRAPH_SCOPES]
export const msAdminConsentUrl = () => 'https://login.microsoftonline.com/organizations/v2.0/adminconsent?' + new URLSearchParams({
  client_id: MS_APP_CLIENT_ID, scope: MS_ADMIN_SCOPES.map((s) => 'https://graph.microsoft.com/' + s).join(' '),
  redirect_uri: 'https://auth.witbitz.chat/mcp-callback', state: 'admin',
}).toString().replace(/\+/g, '%20')
export const MS_ADMIN_LINE = 'Send this to your IT admin; once they approve, everyone in your organization can connect Teams, SharePoint, Outlook and OneDrive in Witbitz Spaces.'
// GOOGLE DOCS, SHEETS AND SLIDES (the owner, 2026-12-20: "Google/Docs/Sheets slide - what about these?" → "Start building on the regular
// api route"; docs/google-calendar-verification.md § Docs, Sheets and Slides). As Google Calendar: the Sentinel's own Google sign-in with Witbitz's Google app, on
// Google's regular APIs — but each of the three is on a host of its own, so each is its own connection, and each has its OWN filed
// provider (the same Google client, one scope: documents / spreadsheets / presentations), so a sign-in asks for that one permission.
// Those scopes are Google's "sensitive" class, as calendar.events: Google reviews the app; no yearly assessment. What they cannot do is
// search or list the person's Drive (the Drive API's restricted scopes) — the assistant works from a link, or makes a new file.
// '' until that app is filed with the Sentinel (tools/file-oauth-provider.mjs) — an unfiled row is NOT in the catalog at all (below),
// so the sheet, Help and the SDK's catalog never list a sign-in that cannot start.
// FILED 2026-12-20 (the owner: "Yes"): a second client in the Calendar project (1006132126670-sukces…, "Witbitz Docs Sheets Slides" — the
// Calendar client's two secrets can no longer be read), three providers, one scope each. Until Google approves the three scopes its
// consent screen says "Google hasn't verified this app" and at most 100 people can connect.
export const GDOCS_PROVIDER = 'prov__8uFLfyJDzQh_vqs'
export const GSHEETS_PROVIDER = 'prov_c6OPzcwYgoV6M2vq'
export const GSLIDES_PROVIDER = 'prov_LVninKbS4MI__U-i'
// The one app for the files a person chooses (`drive.file`, below), filed 2026-12-23: it replaces the three above, whose rows are listed no
// more (kept while Official still signs in with them).
export const GFILES_PROVIDER = 'prov_d8gCGAFueAhlF4QU'
/** Every Google provider of ours: the Android shell opens Google's consent for any of them the same way (connectionsSheet.js oauthOpener). */
export const GOOGLE_PROVIDERS = [GCAL_PROVIDER, GDOCS_PROVIDER, GSHEETS_PROVIDER, GSLIDES_PROVIDER, GFILES_PROVIDER].filter(Boolean)
/** The API hosts a Google sign-in of ours may be finished for — the Sentinel's list (custody.mjs PROVIDER_CATALOG.google.hosts), held equal by a test. */
export const GOOGLE_API_HOSTS = ['www.googleapis.com', 'docs.googleapis.com', 'sheets.googleapis.com', 'slides.googleapis.com']
const GOOGLE_TENANT = 't_815e94f68944437592310c0b80861cd9'
const WIDE_ROWS = [
  { name: "Google Docs", kind: "oauth", tenant: GOOGLE_TENANT, provider: GDOCS_PROVIDER, host: "docs.googleapis.com", reads: "auto", desc: "Read a document you give the link to and, when you approve, add to it, change it or start a new one. It cannot look through your Drive.", cat: "Documents" },
  { name: "Google Sheets", kind: "oauth", tenant: GOOGLE_TENANT, provider: GSHEETS_PROVIDER, host: "sheets.googleapis.com", reads: "auto", desc: "Read the cells of a spreadsheet you give the link to and, when you approve, fill them in, add rows or start a new one. It cannot look through your Drive.", cat: "Documents" },
  { name: "Google Slides", kind: "oauth", tenant: GOOGLE_TENANT, provider: GSLIDES_PROVIDER, host: "slides.googleapis.com", reads: "auto", desc: "Read a presentation you give the link to and, when you approve, add slides, change its text or start a new one. It cannot look through your Drive.", cat: "Documents" },
]
// THE FILES YOU CHOOSE (2026-12-23): Google refused the three permissions above — each opens every document of its kind — and asked for
// `drive.file`: the files the person picks in Google's own list (googleFiles.js; it opens inside the sign-in) and the ones the assistant
// makes. One app (one provider) for the three rows; each row is still its own connection to its own API host. `pick`: the sign-in shows the list.
const PICKED_ROWS = [
  { name: "Google Docs", kind: "oauth", tenant: GOOGLE_TENANT, provider: GFILES_PROVIDER, host: "docs.googleapis.com", scopeMark: FILE_SCOPE, pick: 1, reads: "auto", desc: "Read the documents you choose and, when you approve, add to them, change them or start a new one. It opens no other document.", cat: "Documents" },
  { name: "Google Sheets", kind: "oauth", tenant: GOOGLE_TENANT, provider: GFILES_PROVIDER, host: "sheets.googleapis.com", scopeMark: FILE_SCOPE, pick: 1, reads: "auto", desc: "Read the spreadsheets you choose and, when you approve, write cells, add rows or start a new one. It opens no other spreadsheet.", cat: "Documents" },
  { name: "Google Slides", kind: "oauth", tenant: GOOGLE_TENANT, provider: GFILES_PROVIDER, host: "slides.googleapis.com", scopeMark: FILE_SCOPE, pick: 1, reads: "auto", desc: "Read the presentations you choose and, when you approve, add slides, change their text or start a new one. It opens no other presentation.", cat: "Documents" },
]
/** The three rows as the app `files` (its provider id) makes them: the chosen-files ones once it is filed, the first ones until then. */
export const googleWorkspaceRows = (files = GFILES_PROVIDER) => (files ? PICKED_ROWS.map((r) => ({ ...r, provider: files })) : WIDE_ROWS)
export const GOOGLE_WORKSPACE_ROWS = googleWorkspaceRows()
export const CATALOG = [
  // AN AGENT YOU SEND JOBS TO, not a service you sign in to (the owner, 2026-10-15: "Doesn't grokbot have a connector like
  // other connectors?" → "Yes"). Grok Bot takes MCP servers but offers none; what starts a run from outside is a routine's
  // trigger "When this webhook receives a request": an Endpoint https://grok.com/webhook/automation/<id> and a Signing
  // secret whsec_… — a SIGNED webhook (docs/signed-webhooks.md). Attached through grokRoutine.js; each call is approved.
  { name: "Grok Bot", kind: "webhook", host: "grok.com", desc: "Send a job to one of your Grok Bot routines — you approve each one.", cat: "Agents", png: "/icons/services/grok-bot.png" },
  // CLAUDE CODE (the owner, 2026-10-21: "Let's do Claude code"): the same kind as Grok Bot — a scheduled task's API trigger
  // (a bearer webhook on api.anthropic.com) takes the job, the run reports back through this Space's MCP address. The card and
  // what the room keeps come from jobAgents.js (docs/job-agents.md).
  { name: "Claude Code", kind: "webhook", host: "api.anthropic.com", desc: "Send a job to a Claude Code task in Anthropic's cloud — you approve each one.", cat: "Agents", png: "/icons/services/claude-code.png" },
  // AN AGENT THAT COMES TO YOU (the owner, 2026-10-15: "add a muse ai connector like we did for grokbot"). Meta's Muse takes
  // custom MCP connectors (streamable HTTP, a bearer key) but nothing can start a Muse task from outside — no webhook, no
  // public API (docs/outside-agents.md). So it is ONE way: Muse reaches a Space's private assistant through the Sentinel's
  // MCP door (message_member / get_reply), and a recurring Muse task asks that assistant for work. Set up by connectionsSheet.js openMuse.
  { name: "Muse", kind: "agent", host: "meta.ai", desc: "Let Meta's Muse work with this Space's assistant — it asks for jobs and sends back the results.", cat: "Agents", png: "/icons/services/muse.png" },
  // OpenAI's Dots (the owner, 2026-10-15: "OpenAI new dots bot" → "Do a"): a ChatGPT custom MCP server (name + URL, the key in
  // it). One way for now, as Muse; ChatGPT's MCP Events could push it jobs later (a Sentinel cycle).
  { name: "Dots", kind: "agent", host: "chatgpt.com", desc: "Let your OpenAI dot work with this Space's assistant — it asks for jobs and sends back the results.", cat: "Agents", png: "/icons/services/dots.png" },
  // Anthropic's Claude Duet (the owner, 2026-12-12: "the new Claude duet that needs to be added"; announced 2026-10-21): it uses the
  // connectors on the person's Claude account, and claude.ai takes a custom connector by URL — so as Dots: the URL with the key in it.
  { name: "Claude Duet", kind: "agent", host: "claude.ai", desc: "Let Claude Duet work with this Space's assistant — it asks for jobs and sends back the results.", cat: "Agents", png: "/icons/services/claude-code.png" },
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
  { name: "Slack", url: "https://mcp.slack.com/mcp", desc: "Read, search and post in your Slack channels and messages. Not open to every workspace yet: until Slack approves Witbitz's app, only its own workspace can sign in.", cat: "Productivity", registered: true }, // Witbitz's Slack app (tools/slack/app-manifest.json), filed 2026-12-16: prov_L2cvlXqvnobDG4Ov — until the Slack Marketplace approves it, only its own workspace can sign in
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
  { name: "Cloudflare Docs", url: "https://docs.mcp.cloudflare.com/mcp", desc: "Cloudflare’s developer documentation.", cat: "Research" },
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
  { name: "Microsoft 365", kind: "oauth", tenant: "t_815e94f68944437592310c0b80861cd9", provider: MS365_PROVIDER, host: "graph.microsoft.com", reads: "auto", scopeMark: "Mail.ReadWrite", desc: "Outlook mail and calendar, and your OneDrive files by name and link — reads at once, sends and changes when you approve.", cat: "Productivity", png: "/icons/services/microsoft-365.svg" }, // Graph through the Sentinel (the owner, 2026-12-16: Microsoft's own MCP servers need a Copilot licence per user)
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
  ...GOOGLE_WORKSPACE_ROWS.filter((r) => r.provider), // Google Docs / Sheets / Slides: each only once its app is filed (above)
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
  { name: "Gmail", kind: "mailbox", host: "mail.google.com", desc: "Forward the mail you choose to your Witbitz Mail address — any Space you add it to can search and read it.", cat: "Email" },
]
export const CATEGORY_ORDER = ["Agents", "Engineering", "Productivity", "Documents", "Design", "Meetings", "Scheduling", "Sales", "Marketing", "Customer support", "Data analytics", "Hiring", "Finance", "Travel", "Health", "Research", "Email"]

// A connection made through Witbitz's own sign-in to a service's API (kind 'oauth', the Sentinel's provider) whose entry says its reads
// run without asking (Google Calendar): a room keeps `reads: 'auto'` on it (connSpaces entryFor; agent/connectionTools.mjs readsRunAlone).
export const readsAutoFor = (c) => !!c && c.provider === 'oauth2' && CATALOG.some((x) => x.kind === 'oauth' && x.host === c.host && x.reads === 'auto')
// ONE MICROSOFT SIGN-IN, SEVERAL ROWS (Microsoft 365, Outlook, Outlook Calendar and OneDrive share graph.microsoft.com): a row is
// identified by its NAME, never by its host alone. A connection belongs to a row when it was made through Witbitz's sign-in on the row's
// host under the row's name — one with no name counts for every row on its host. The Connections list and Help ask this one question
// (sync sweep 2026-12-19: Help matched the first Graph connection, and said OneDrive was connected when only Outlook was).
// …and, where the listing names the connection's scopes, they carry the row's `scopeMark` (the two Microsoft sign-ins on one host: a
// connection made under the OLD Teams row, before Teams had its own sign-in, is a Microsoft 365 one). A caller may pass a bare
// { name, host } (Help): the row's mark is looked up by its name.
const scopeFits = (row, c) => {
  const mark = String((row && (row.scopeMark || ((CATALOG.find((x) => x.kind === 'oauth' && x.name === row.name && x.host === row.host) || {}).scopeMark))) || '').toLowerCase()
  if (!mark || typeof (c && c.scope) !== 'string') return true // no mark, or a listing that does not say: by the name alone, as before
  return c.scope.split(/\s+/).some((t) => t.split('/').pop().toLowerCase() === mark) // "Chat.ReadWrite" or "https://graph.microsoft.com/Chat.ReadWrite"
}
export const oauthRowConnected = (row, c) => !!(row && c) && c.provider === 'oauth2' && String(c.host || '').toLowerCase() === String(row.host || '').toLowerCase() && (!c.label || c.label === row.name) && scopeFits(row, c)
// …and the other way: the row a connection came from — to sign in to it again (Reconnect). A Space's entry carries no provider but keeps
// `reads: 'auto'` (readsAutoFor), so either marks it. → the row (by the name it was connected under, else the first on its host) or null
export function oauthRowOf (c) {
  if (!c || !(c.provider === 'oauth2' || c.reads === 'auto')) return null
  const host = String(c.host || '').toLowerCase()
  const rows = CATALOG.filter((x) => x.kind === 'oauth' && x.provider && x.host === host)
  const fits = rows.filter((x) => scopeFits(x, c)) // the sign-in its scopes came from (the old Teams connection → Microsoft 365's)
  return fits.find((x) => x.name === c.label) || fits[0] || rows.find((x) => x.name === c.label) || rows[0] || null
}
/** The catalog row whose line a connection named `name` wears: its own row when its scopes fit it, else the first row on its host
 *  they fit (connRows.js infoFor) — or null to leave it to the caller. */
export function oauthRowForLine (name, host, scope) {
  const own = CATALOG.find((x) => x.kind === 'oauth' && x.name === name)
  if (!own || typeof scope !== 'string' || scopeFits(own, { scope })) return null
  return CATALOG.find((x) => x.kind === 'oauth' && x.provider && x.host === String(host || '').toLowerCase() && scopeFits(x, { scope })) || null
}
