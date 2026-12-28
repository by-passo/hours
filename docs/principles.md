# Passo Hours · Product principles and positioning

**Passo Works · 18 December 2026 · Internal guide**

> Source: `passo-hours-principles.md`, with a synthetic invoice example. These are product goals, not claims about the pilot. See the [roadmap](roadmap.md) for evidence and [current decisions](roadmap.md#current-decisions) for the native side-panel extension scope. Notion page controls are not currently authorized.

Use this document when deciding what to build, what to show a prospective customer and which claims are ready for publication. The capabilities below describe the product we intend to ship. The current prototype demonstrates interactions with sample data.

## Who we are building for

Start with an independent professional or a small remote team that bills clients for time. They already have projects, agreed rates, payment accounts and a history they cannot afford to lose. They want to move between client tasks and their own workspace during the day, send an understandable bill at the end of the week and answer a client’s question about unpaid work without searching several systems.

**Personal tracking is a secondary use case, not a different product.** Someone tracking “Studying” should only need a project name. Count that time in the timesheet, reports and hours budget without inventing a client, a currency or an hourly rate. A client’s non-billable work is different: keep the client relationship even when no money is involved.

The first person to convince may already love their tracker. **The reason to switch is the freedom to run a familiar workflow on infrastructure they choose, with a credible way to take their records elsewhere.** The experience has to be good enough to keep using every morning.

Test this positioning statement with customers.

> Track the work, show clients what they owe and keep control of your records. Host it yourself for free, start on Free Cloud, or upgrade for team and branding features.

Treat that statement as a hypothesis until the release passes the checks below.

## Principles that guide the product

### 1. Make control something people can exercise

Self-hosting should support a complete billing cycle without a Passo Hours Cloud account. Publish the source, license, installation steps, upgrade path and recovery procedures. Explain server, email, storage and backup costs alongside the free software option. Make it clear who operates each service.

Free Cloud should let one freelancer complete the whole process, including a client payment and an export. State the limits before signup. An upgrade buys additional capacity, collaboration and white labeling. The value of managed hosting is the operational work Passo takes on. Describe exactly who handles updates, recovery and support. Give both editions usable exports. A hosted customer should be able to move to their own server with the history, original documents and outstanding balances intact.

### 2. Make switching safe before asking anyone to commit

Ask for a workspace name and confirm the detected time zone first. Offer **Import from another platform** before asking for a first project and again at review. Neither migration nor a project is required. Show what the importer found, what it could match and what requires a decision. Keep unknown billing history out of new invoices. Preserve original identifiers and documents, even when new invoices follow another numbering scheme.

A useful migration result tells the owner whether last month’s hours and current balances agree, client by client and currency by currency. Let them investigate discrepancies before they retire their existing account.

### 3. Respect the interruption

A freelancer stepping away from a task should be able to resume it without rebuilding its context. Keep one timer in the web sidebar and one compact extension side panel for that same session. A task is the description of the work logged on a time entry. Carry the project, task, billable choice and named rate forward. Group repeated work within a day while preserving each interval for corrections.

Use Calendar to spot gaps, Week for totals and Day to resume familiar work. Keep the short list of recent tasks in the extension. Keep a project’s color and name consistent across views. When a project has a budget, show what remains and how quickly the team is using it. Display internal costs only when the business has supplied them.

A freelancer working in someone else’s Notion workspace should be able to start a timer without asking the owner to change the database. Show the action only in the member’s browser with permission. Keep task links and suggestions private. Make the toolbar useful even when a site integration is switched off.

### 4. Make tracking trustworthy for the person doing the work

Give people control over reminders, suggestions and idle adjustments. Someone reading documentation away from the keyboard may still be working. Preserve that time until they decide. Keep personal activity signals on the device.

Team members should understand which project and rate category they selected. Owners decide who sees prices, costs and invoices. Clients see agreed project estimates and the wording the owner reviewed on issued invoices. Make the scope of a private link clear to the person sharing it, including what happens if it is forwarded.

### 5. Let a client explain the bill

A client opening a bookmark on a phone should be able to state what is due, when it is due and which work it covers. Keep estimates separate from the balance. Use a consistent invoice table with status first, a recognizable reference and an aligned amount. Show missing details to the person who can fix them.

Give each issued invoice a stable reference. For example, `DEMO-2026-12-005` identifies the fifth invoice the example issuer issued in December across all clients and currencies. Keep the same reference wherever the client sees that bill. Preserve references from earlier systems.

Let each project follow its agreed billing rhythm. Make weekly, every 14 days, monthly and manual schedules easy to distinguish from the payment deadline.

A payment covering five invoices should settle against those five records. If one is paid separately, retire the outdated combined payment option immediately. The client should only encounter actions they can complete.

### 6. Fit the business on both sides of the invoice

A Brazilian freelancer may accept a US transfer from one client and Pix from another. Let sellers configure receiving accounts and methods in their own language, then offer clients only the choices that fit their agreement. Keep the agreed currency, accepted quote, fees and actual payout distinct.

Use the full product name **Passo Hours**. Give each business its own identity across the workspace, invoices, email and portal. Keep the issuer’s name on the bill. Give sellers a manual route for unsupported providers. Ask permission before sharing integration requests from self-hosted installations.

**The business chooses its brand. Each person chooses how to view it.** Start with System on every surface and let each person select Light or Dark. Two colleagues can use opposite appearances. A private portal visitor can change their own view independently of the issuer.

In the Passo Hours light theme, pair warm ivory with brown. In dark mode, use charcoal and peach with a pitch-black portal. Keep the balance easy to find in either mode. Invoices lead, followed by reviewed tasks and the team. Adapt a custom accent separately for each theme and test all text on its actual surface, including the smallest helper label. Show the business both versions before it publishes changes.

### 7. Let each person choose what their assistant can do

People should be able to ask “What does this client owe?” and get an answer that distinguishes outstanding invoices from work still in progress. Offer MCP at launch across managed and self-hosted installations. Let a member choose a compatible assistant, limit its access and disconnect it at any time.

Let people grant each connected application just the tools they want it to use within their own role. An assistant can run a timer, organize projects, prepare and issue invoices or record receipts directly. Any confirmation prompt belongs to the connected application and may depend on its settings. Show each person what changed, when and through which application. Recording a receipt moves no funds.

## Proof to collect before launching the marketing site

| Proposed claim                    | Demonstration required                                                                                                                                                                                                                                     |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open source and free to self-host | Publish an approved license. Have an independent operator install a tagged release on a clean server and complete a billing cycle. List external dependencies and costs.                                                                                   |
| Take your records with you        | Export a hosted workspace, restore it on a separate server and compare hours, rates, allocations, documents and balances. Document which credentials and client links need renewal.                                                                        |
| Bring your Clockify history       | Import the same export twice. Show identical results, a clear exception list and preserved invoice numbers. Publish a coverage table.                                                                                                                      |
| Track inside a Notion task        | Start in a permitted web task, switch tasks and stop from the workspace. Verify that no database edits or duplicate sessions occurred.                                                                                                                     |
| Track offline                     | Start and stop while disconnected, restart the browser, then reconnect. Show one recovered interval and demonstrate overlap resolution.                                                                                                                    |
| Share a client-specific view      | Use two clients and two workspaces. Test that unrelated records, private notes and drafts stay hidden. Revoke one link and check an already-open session.                                                                                                  |
| Readable under your own brand     | Pick a bright brand color and preview the invoice action in both modes. Two people choose different themes. Switch one device’s system setting, verify that only System follows it, and check the onboarding heading and calendar labels.                  |
| Bill through a personal assistant | On both hosting models, connect one member for reporting and another for billing. Issue an invoice and record a payment directly from the billing connection. Retry each action and verify a single result. Disconnect one and show the other still works. |
| Support international billing     | Demonstrate a domestic and an overseas invoice. Label manual instructions, generated codes and automatically confirmed payments separately. Show what happens when a quote expires.                                                                        |

## Questions for the first customer interviews

- **Freelancer** · Walk us through the last time a client asked whether they owed you money. Which records did you have to open?
- **Team member** · Show us how you resume interrupted work. What information would you be uncomfortable sharing with a manager or client?
- **Self-hosting operator** · What would you need to restore on a different server tomorrow? Which maintenance tasks would you pay someone else to handle?
- **Client** · Open the sample portal and explain what you would pay today. Which figure, if any, made you hesitate?
- **Prospective switcher** · What would have to survive migration for you to cancel your current subscription? What would make you stay?

## Three stories for a future comparison

| Customer question                        | Show the same task in each product                                                                                         | What to measure                                                                 |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| I like my tracker. Why move?             | Move a month of work, issue the next invoice, then recover the workspace on a server the customer controls.                | Setup time, missing data, ongoing operator work and what the customer pays for. |
| Can I resume the right work quickly?     | Resume an interrupted feature at its special rate, switch devices and correct a non-billable interval.                     | Steps, lost context and accuracy of the final bill.                             |
| Can my client answer their own question? | Ask a client to identify an outstanding balance after a partial payment, verify the work and find a usable payment method. | Whether the client reaches the correct amount without asking the freelancer.    |

Ask whether the customer wants to maintain a server at all. For a solo freelancer who values hands-off operation, compare the managed plan against the service they already enjoy. Quote the real cost of running the self-hosted option, including time spent maintaining it.

## How to use this later

Lead with the customer story that interviews support. Pair each promise with a working demonstration and its limits. For future comparison pages, run the same tasks on dated, documented product versions and include situations where the alternative fits better. Use Umami on public pages to distinguish interest in self-hosting, Free Cloud and paid hosting. Keep billing records and private portal activity out of marketing analytics.
