# n8n-nodes-blotato

This is an n8n community node. It lets you use Blotato in your n8n workflows.

Blotato is an AI-powered content engine that enables content creation, publishing, and scheduling across multiple social media platforms through a unified API.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/reference/license/) workflow automation platform.

[Installation](#installation)  
[Operations](#operations)  
[Credentials](#credentials)
[Compatibility](#compatibility)  
[Usage](#usage) 
[Resources](#resources)  
[Support](#support)  

## Installation

Follow the [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) in the n8n community nodes documentation.

## Operations

Choose a resource and an operation in the Blotato node.

### Video Resource
Create AI-generated visuals from templates, such as videos, carousels, slideshows, infographics, and images.
- **Create Visual** generates a visual from a template. Templates that generate AI images or videos [use Blotato credits](https://help.blotato.com/support/faqs). Check **Billing → Get Credit Balance** before running.
- **Get Visual**: Retrieve visual status and details by ID
- **Delete**: Remove a visual by ID
- **Features**:
  - Template-based generation of visual assets
  - Dynamic input fields based on template requirements
  - Support for leading AI image and video models
  - Automatic rendering upon creation

### Media Upload
- **Upload** accepts a public URL or binary data up to 15 MB with **Use Binary Data** enabled. This operation keeps the original response, including the media ID.
- **Presigned Upload (Local Files)** sends a binary image or video from a previous node. Set **Input Binary Field** to the field containing the file (default `data`). If the incoming file has no name or extension, add **Options → File Name** and include the matching extension. For an AI Agent, supply the file on the agent's input and process one item at a time.

The [direct upload](https://help.blotato.com/rest-api-reference/publish-post/upload-media-v2-media#presigned-upload-local-files) returns a public `url` after the transfer succeeds. Map `{{ $json.url }}` to **Post → Create → Media URLs**. Anyone with the URL can access the file. Uploading a file does not publish a social post.

Direct uploads follow [Blotato plan limits](https://help.blotato.com/settings/billing-and-credits#plan-limits) and your n8n instance's resource limits. For larger files, use storage-backed binary data so the node can stream the file.

### Post Publish
Post content across multiple social media platforms using the Post resource.
- **Platforms supported**: Twitter, LinkedIn, Facebook, Instagram, Pinterest, TikTok, Threads, Bluesky, YouTube, Slack, Discord, Google Business Profile, Telegram
- **Operations**:
  - **Create**: Publish content to social media platforms
  - **Get Status** checks a submission using the `postSubmissionId` returned by Create. Saved workflows using Get continue to work.
  - **Get Many** lists scheduled, published and failed posts in a time window.
- **Features**:
  - Multi-platform publishing with a single workflow
  - Schedule posts for later or use the next available free slot
  - Add captions, hashtags, and media
  - Platform-specific options, such as, but not limited to:
    - YouTube: Privacy settings, subscriber notifications, Made for Kids setting, Contains Synthetic Media, thumbnails and playlists
    - Pinterest: Board selection, pin title, alt text, and link
    - TikTok: Privacy levels, comment/duet settings, Post as Draft, Slideshow Title, Image Cover Index, Video Cover Timestamp
    - Instagram: Post, Reel, or Story options, Trial Reels, Audio Name (for Reels), Collaborators
    - LinkedIn: Personal profile or Company page
    - Facebook: Page selection, Reels and Stories
    - Slack: Connected channels, text and images
    - Discord: Text, announcement and forum channels, images, videos and threads
    - Google Business Profile: Location updates, events and offers
    - Telegram: Channels and groups, formatting, albums, threads and delivery options
    - Threads: Reply control settings
  - **Note**: Instagram, TikTok, Pinterest, and YouTube require at least one media file (image or video) to be included in posts.
  - Rate limit: 30 requests per minute

### Analytics

**Analytics → Top Posts** returns one item per published post, highest first. By default it ranks the last 30 days of posts by views across all supported platforms. Set **Ranked By** to Views, Likes, Comments or Reach. **Limit** defaults to 20 and accepts 1 to 100 posts per input.

- **Filters → Platform** selects one of Bluesky, Facebook, Instagram, Pinterest, Threads, TikTok, Twitter or YouTube. Leave it out to include all eight.
- **Filters → Since** and **Until** select posts by publication time, including both endpoints. Blotato ranks them using the latest stored metrics. A post published last month can include views gained this month.

For example, to find the five most liked Instagram posts published in the last week, choose **Likes**, set **Limit** to 5, select **Instagram** and set **Since** to `{{ $now.minus({ days: 7 }).toISO() }}`.

Use `id` as the published post ID. Each item includes the content, platform, publication time, media URLs and a nullable `postUrl`. Check `latestMetrics.metrics` for available values and `metricsHistory` for snapshots, oldest first. Counts are strings. A post awaiting its first snapshot may have no `latestMetrics` and an empty history. Twitter rankings can use impressions for views and replies for comments.

See [Blotato’s Analytics reference](https://help.blotato.com/rest-api-reference/analytics#list-top-performing-posts) for supported metrics and collection schedules.

**Analytics → Performance by Platform** compares posts published in the last 24 hours by default. Set **Filters → Since** and **Until** to change the publication window. Both boundaries are inclusive. Choose **Time Bucket → Hour** (default) or **Day** to group posts by their publication time in UTC.

For a weekly report, select **Day** and set **Since** to `{{ $now.minus({ days: 7 }).toISO() }}`. Each post contributes its latest cumulative metrics to the day it was published, including engagement received on later days.

The [platform results](https://help.blotato.com/rest-api-reference/analytics#list-performance-by-platform) contain one item per platform with analytics, highest engagement first. Use an n8n Filter on `platform` to keep one platform or Split Out on `buckets` to get one row per interval. Buckets are oldest first and skip intervals without posts.

- `postsCount` is the number of posts with analytics. Metric counts are strings.
- `engagementsCount` includes likes, comments or replies, shares and saves. The response also includes `likesCount` and `commentsCount`.
- `viewsCount` is null when neither views nor impressions are available. A reported zero is `"0"`.

**Analytics → Get Analytics Summary** returns one report per input. The default window covers the last 30 days. **Since** and **Until** include posts published or failed at either boundary. Set **Time Bucket** to **Hour** (default) or **Day**.

Use `publishedCount` and `failedCount` for overall publishing totals. The `platforms` and `buckets` arrays break those counts down by platform and by UTC interval. The [summary](https://help.blotato.com/rest-api-reference/analytics#get-analytics-summary) keeps publishing totals even when `metrics` is null. When available, `metrics.postsCount` counts only posts with analytics, so it can be lower than `publishedCount`. Views, likes and comments are string totals from the latest snapshots.

**Analytics → Get Post Analytics** returns the latest stored metrics and snapshot history for a single published post. Pick a **Published Post** from the list or choose **By ID** and map `{{ $json.id }}` from **Top Posts** or **Published Post → Get Many**. Use the submission ID from **Post → Create** only for **Get Status**.

The [post analytics request](https://help.blotato.com/rest-api-reference/analytics#get-post-analytics) reads stored snapshots, oldest first, without refreshing them. A null `metrics` means no snapshot has been stored yet. An empty object means a snapshot exists with no values available. Check `lastFetchedAt` for the last successful snapshot and `lastError` for collection problems.

### Billing

**Billing → Get Credit Balance** returns the API key's account email, remaining credits, purchase quantity range and current USD price per 1,000 credits. Confirm the account and price first. Credits cannot be transferred between accounts.

**Billing → Buy Credits** creates one Stripe checkout link per input item. Set **Quantity** to a whole number from 1,000 to 10,000. Add **Options → Referral Code** only if applicable. The account owner opens `checkoutUrl` in a browser and pays at checkout. Creating the link does not charge the account or increase its balance.

Keep the account email and checkout URL private when sharing execution data or agent output. Blotato limits [checkout link requests](https://help.blotato.com/rest-api-reference/credits#buy-credits) to 10 per hour.

### Comments

**Comment → Get Many** returns one item per Instagram or Facebook Page comment, newest first. The default limit is 50. Enable **Return All** to follow every page. Each item already contains the full comment.

Under **Filters**, choose platforms, a connected account, a post or a parent comment. **Post → By ID** accepts a Blotato published post ID or a post submission ID. **Parent Comment** returns direct replies to one top-level comment. **Since** and **Until** include the selected times and can be used separately.

**Comment → Get** looks up a saved comment or checks its current status. Select it from the list or choose **By ID** and map `{{ $json.id }}` from an earlier comment. Use the Blotato `id` for lookups. The separate `platformCommentId` belongs to Instagram or Facebook.

- Use an n8n Filter with `isAuthor` set to false to keep audience comments. Your own comments have `isAuthor` set to true.
- Top-level comments have a null `parentCommentId`. Replies carry the parent’s Blotato comment ID. Author information and `postId` can be missing.
- Get Many and Get only read comments. A failed comment can still be retrieved with its `status`, `errorCode` and `errorMessage`.

The [Comments API](https://help.blotato.com/rest-api-reference/comments) is available on all plans and the trial. Blotato keeps up to 45 days of comments captured after comment access was enabled. Older history is not imported. If permissions are missing, reconnect the account in Blotato.

#### New Comment trigger

Start a workflow with **Blotato Trigger → New Comment**. Choose Instagram or Facebook and a connected account. The trigger reads posted audience comments every minute by default and ignores comments from your own account. To watch a single post, use **Filters → Published Post**. You can select it from the list or enter a published post ID or post submission ID. Facebook comments are scoped by account. The API has no separate Page filter.

- **Fetch Test Event** previews the latest matching comment without changing the published workflow’s progress. Test the trigger on its own so an old comment cannot run a connected reply action.
- **Publish** to start watching new comments. The first check skips history. Changing the account, credential, platform, post or reply setting starts fresh. A poll can return multiple items, oldest first, with the original [comment fields](https://help.blotato.com/rest-api-reference/comments#comment-object).
- **Include Replies** is off by default. Turn it on to monitor audience replies too. Before **Comment → Reply**, filter to items where `parentCommentId` is null. Use **Parent Comment → By ID** with `{{ $json.id }}`. For keyword matching, add an n8n Filter on `text`.

The trigger rechecks five minutes of recent comments and uses their Blotato IDs to suppress duplicates. Comments delayed longer can be missed. A failed page leaves the last completed poll intact. For actions that must run only once, check the comment ID against previously processed IDs before sending.

#### Public comments and replies

**Comment → Post** publishes a new top-level comment. Choose a published Instagram or Facebook Page post, or enter its Blotato published post ID. Use the `id` from **Published Post → Get Many**. Submission IDs, schedule IDs and native platform post IDs cannot be used for this action.

**Comment → Reply** publishes a public reply to a posted top-level comment. Choose **Parent Comment** or use **By ID** with `{{ $json.id }}` from the incoming comment. The node looks up the parent’s post. If its `postId` is missing, select the same post under **Options → Published Post**. A missing parent or a reply to a reply stops the operation. For a private response, use **Message → Send → Comment Author (Private Reply)**.

Each input item creates a separate public comment or reply. Filter a list before connecting it to Reply. For audience questions, select `isAuthor` equal to false, `status` equal to `posted` and `parentCommentId` equal to null. Replying to someone in your audience counts them as a [monthly active contact](https://help.blotato.com/settings/billing-and-credits#active-contacts). Exceeding the allowance may incur charges or block replies on trial and legacy plans. Replies to your own comments do not count.

Instagram allows 2,200 characters and Facebook allows 8,000. Facebook replies must also fit within 8,000 UTF-8 bytes. Limit writes to 30 per minute. A `queued` result means Blotato accepted the request. Use **Comment → Get** with the returned `id` to check for `posted` or `failed`. If a request times out, check **Comment → Get Many** before retrying to avoid duplicate public comments.

### Conversations

**Conversation → Get Many** lists [Instagram and Facebook Page conversations](https://help.blotato.com/rest-api-reference/messages) by most recent activity. It returns up to 50 conversations by default. Change **Limit** or enable **Return All** to fetch additional pages automatically. Under **Filters**, select a platform, a connected account or both.

**Conversation → Get** retrieves one conversation from the list or by its Blotato ID. Use **By ID** with `{{ $json.id }}` to use an earlier item. Both operations return the conversation ID, account ID, platform, participants and timestamps. Participant names and handles may be missing. To read the messages, pass the conversation ID to **Message → Get Many**.

If access is denied, check [inbox permissions](https://help.blotato.com/web-app-features/inbox) and reconnect the account in Blotato if needed.

### New Message trigger

Start a workflow with **Blotato Trigger → New Message**. Select your Blotato credential, Instagram or Facebook, and one connected account. For Facebook, choose the receiving Page. **Poll Times** defaults to every minute. The trigger only reads the inbox. It ignores outgoing replies.

- **Fetch Test Event** returns the most recent matching incoming DM, if available. It leaves the published workflow’s progress unchanged. Test the trigger on its own to avoid running a connected Send action with an older DM.
- **Publish** to start watching for new messages. The first check skips existing history. Changing the credential, platform, account or Page starts a new check for that selection. Restarting n8n with saved progress resumes the same inbox.
- One poll can start a workflow with multiple items. Each item contains the [message fields](https://help.blotato.com/rest-api-reference/messages#list-messages) and the selected `accountId`. The trigger reads all new pages and returns incoming DMs oldest first. For Facebook, the incoming `recipientId` must match the selected Page.
- To reply, use **Message → Send → Message Sender** with the same account and Page. Set **Incoming Message → By ID** to `{{ $json.id }}`. Check that `senderId` and `conversationId` are present before replying.

The trigger rechecks the previous five minutes for delayed messages and remembers recent IDs to suppress duplicates. Older delayed messages can be missed. If a page fails, the next check retries from the last completed poll. For actions that should only run once, use the message ID to guard against replay after a workflow failure.

### Messages

**Message → Get Many** returns one item per direct message, newest first. The default limit is 50. Enable **Return All** to follow additional pages automatically. Filter by platform, account or conversation. Selecting Instagram or Facebook narrows the account and conversation lists. Blotato [retains messages for up to 45 days](https://help.blotato.com/rest-api-reference/messages).

To read a thread, connect **Conversation → Get** to **Message → Get Many**. In **Filters → Conversation**, choose **By ID** and enter `{{ $json.id }}`. The resulting items include the message text, direction, status and any payload or delivery error. Some messages have no conversation or sender ID.

**Message → Get** retrieves one message by its Blotato message ID. Select a recent message or map `{{ $json.id }}` from a message item to check its current status. The picker labels omit message text. Both operations return private content, so consider who can access workflow executions.

**Message → Send** sends one private message per input item. Choose your Instagram or Facebook account and, for Facebook, the sending Page. Filter incoming items before connecting a list operation to Send. Under **Send To**, choose one recipient source.

- **Message Sender** resolves the sender of an incoming message and checks the conversation belongs to the selected account. Choose the message or use **By ID** with `{{ $json.id }}` from a single incoming message.
- **Comment Author (Private Reply)** sends a DM to the author of an eligible comment. Use the Blotato comment ID. The public comment stays unchanged. You can send one private reply per comment within seven days.
- **Recipient ID** accepts an existing contact’s platform ID. Keep it as a string to preserve long IDs. For incoming messages, use `{{ $json.senderId }}`.

Standard replies must be sent within 24 hours of the latest incoming message. Blotato checks the current window. Use **Options → Response Type** only when permitted by the platform. **Message Tag** requires an approved tag. A new [active contact](https://help.blotato.com/settings/billing-and-credits#active-contacts) may affect your plan charges.

Add up to three buttons or 13 quick replies. Buttons limit the text to 640 characters. Facebook allows 2,000 characters without buttons. For Instagram, the [Messages API](https://help.blotato.com/rest-api-reference/messages) specifies 1,000 UTF-8 bytes and the [Instagram FAQ](https://help.blotato.com/social-accounts-and-platform-faqs/instagram/limitations) lists 1,000 characters. Stay within 1,000 bytes, especially with emojis. The node never truncates text.

A `queued` response means Blotato accepted the request. Check delivery later with **Message → Get** using the returned `id`. If a send times out, check **Message → Get Many** before retrying to avoid duplicates. Limit sends to 30 per minute.

### DM automations

**DM Automation → Get Many** lists non-archived Instagram and Facebook automations, newest created first. Each item includes the automation settings and `stats` with triggered, completed and failed runs over the last 24 hours. `stats.lastRunAt` is null if it has never run. The default limit is 50. Enable **Return All** to follow all pages, then use an n8n Filter on `platform`, `accountId` or `isActive` to narrow the results.

**DM Automation → Get** returns one automation. Select it from the list or choose **By ID** and enter `{{ $json.id }}` from Get Many. You can also enter an archived automation’s ID. The result includes the configured messages and triggers at the same paths as Get Many. Only Get Many includes the 24-hour `stats` object.

- `id` identifies the automation. Each entry in `triggers` has its own ID. Check the automation’s `isActive` separately from the individual trigger settings.
- Get and Get Many are read-only. They do not send messages, activate automations or add DM slots. Webhook URLs and headers are omitted from results. Message text and other configuration can still appear in execution history and agent responses.

#### Get DM automation analytics

Use **DM Automation → Get Analytics** to check one automation. Select it from the list or choose **By ID**. To check several automations, connect **Get Many** and map `{{ $json.id }}` to **By ID**.

Each input produces one item with four [run counts](https://help.blotato.com/rest-api-reference/dm-automations#get-analytics). The all-time totals are `triggered` (started), `completed` (finished successfully) and `failed` (ended in error). Runs still in progress, expired or superseded count toward `triggered` only. The `issues` count covers failures in the last seven days. Those failures are already included in `failed`.

To investigate recent failures, use `{{ $json.issues > 0 }}` in an n8n If node. On the true branch, select the same automation in **List Runs**, set **Status** to **Failed** and set **Since** to seven days ago.

#### List runs of a DM automation

Use **DM Automation → List Runs** to see what happened each time one automation ran. Select an automation from the list or use **By ID** with its ID from **Get Many**. The default **Limit** is 50 runs per input item. **Return All** follows every page. The node fetches up to 250 runs per request and preserves Blotato’s order.

- **Filters → Status** accepts any combination of Completed, Expired, Failed, Running, Superseded and Waiting. Leave it empty to include all statuses.
- **Filters → Since** includes runs with activity at or after the selected time. For example, a run that started yesterday and failed today matches a filter starting at midnight today.

Each matching run produces one item with its own `id`, `contactId`, `platform`, `status`, `createdAt` and `updatedAt`. No matches produce zero items. A failed run is a result you can route with an n8n Filter. Check `error.message` and any recovery guidance in `error.action`. A request failure raises a node error. Contact IDs and run errors may appear in execution history and agent output.

See [List Runs](https://help.blotato.com/rest-api-reference/dm-automations#list-runs) for the response format.

#### List logs for a DM automation

Use **DM Automation → List Logs** to see what happened during a run. Choose the automation from the list or use **By ID**.

- To investigate failed runs, set **Filters → Status** to **Failed** in **List Runs**. Connect it to **List Logs**, select the same automation and set **Filters → Flow Run ID** to `{{ $json.id }}`. Each input run gets its own logs.
- To see logs across all runs, remove the **Flow Run ID** filter and call **List Logs** once per automation. Leaving a selected filter blank raises an error.

The default **Limit** is 50 entries per input item. **Return All** reads every page, up to 250 entries per request. Each [log entry](https://help.blotato.com/rest-api-reference/dm-automations#list-logs) produces one item, newest first, with `id`, `flowRunId`, `nodeId`, `level`, `message`, `context` and `createdAt`. A null `nodeId` means the entry applies to the whole run.

An `error` entry is a result. To keep only errors, add an n8n Filter after **List Logs** and check whether `level` equals `error`. Review `message` and `context` for sensitive data before sharing execution history or agent output.

#### Create a DM automation

**DM Automation → Create** saves one inactive draft per input item. It does not send a message or use a DM slot. This applies to workflow and AI Agent calls. The output includes the automation ID, `isActive: false` and the configured triggers. A trigger can be enabled inside an inactive draft. Check the top-level `isActive` field for the automation’s status.

1. Enter a name of up to 60 characters. Choose Instagram or Facebook, the connected account and, for Facebook, the Page.
2. Under **When Someone**, choose **Comments**, **Sends a DM**, **Both** or **None**. For a comment trigger, choose **On a Specific Post or Reel** and select a post or enter its tracked Blotato ID, such as `postId` from Comment → Get Many. **On Any Post or Reel** applies to the entire account. Only top-level comments qualify.
3. Enter one keyword or phrase per line for each trigger. **Starts or Ends With** matches at either end, **Is Exactly** matches the whole text and **Contains** can match part of a word. Choose **Match All** explicitly to match every eligible comment or incoming text DM.
4. Enter the main DM of up to 640 characters. **Reply to the Comment** defaults to **Off**. Choose **Blotato Defaults** or **Custom** with 3–6 variants to reply publicly after the first DM once the automation is live.
5. Under **Options**, add up to three link buttons, an opening DM for comments, an Instagram follow check, an email request or a follow-up after 1–1,380 minutes. A follow-up with a comment trigger needs an opening DM. **Call a Webhook** sends a request to a public URL after the main DM. Methods other than GET can send contact data. Keep secrets out of the URL because n8n stores it in the workflow. Custom webhook headers are unsupported.

If creation is unconfirmed, check **Get Many** before retrying to avoid a duplicate. Review the draft in Blotato before turning it on. Publishing on another account when all [DM slots](https://help.blotato.com/settings/billing-and-credits#dm-slots) are in use can add a paid slot immediately.

#### Update a DM automation

**DM Automation → Update** edits one automation per input item. Select it from the list or use **By ID**. The platform, account and Page stay fixed. Edits to live automations apply immediately to new runs. Runs already in progress finish on their original version.

- Leave **State** on **Keep Current** to preserve the automation’s status. For a message-only edit, add **Message** under **Update Fields**. Only the new message is sent.
- Choose **Move to Draft** or **Publish** to change status, with or without other edits. Publishing by ID can restore an archived automation. Publishing on another account when all [DM slots](https://help.blotato.com/settings/billing-and-credits#dm-slots) are in use can incur an immediate prorated charge. Moving to draft does not automatically reduce the bill.
- Choose the steps to edit under **Update Fields**, such as **Ask for a Follow**, **Ask for an Email Address** or **Send a Follow-Up**. Each selected option replaces its current value in full. Replacing a webhook drops existing custom headers. Use **Update Fields → Remove Fields** to clear optional settings.
- For a trigger edit, leave unchanged settings on **Keep Current**. Choose **Replace** and enter one keyword per line, or choose **Match All** to remove keyword filtering. For comments, **On a Specific Post or Reel** requires a tracked Blotato post ID. **On Any Post or Reel** removes the post filter.

Trigger edits read the current automation and replace its trigger list, preserving other rules and their enabled states. Avoid simultaneous trigger edits because one can overwrite another. Even a message edit can change trigger IDs. Use the latest IDs returned by Update. A live automation needs at least one enabled trigger. To remove all triggers, select **Move to Draft** in the same request.

The result omits webhook URLs and headers. If an update is unconfirmed, check **Get** before retrying.

#### Enable or disable a DM automation trigger

Use **DM Automation → Update Trigger** to change one existing rule. For example, to pause automatic replies to incoming DMs while keeping comment replies running, select the automation, choose **Sends a DM** and select **Disable**. Choose **Comments** to control the comment rule instead.

The node looks up the current trigger ID on each run and returns the updated trigger. Its `isActive` field describes that rule. Repeating **Enable** or **Disable** requests the same state each time.

Changes take effect immediately on live automations. Enable another trigger first if you want to disable the last enabled rule, or use **Update → Move to Draft** to stop the automation. A draft can have both rules disabled. Enabling a trigger on a draft leaves it unpublished.

If the rule is missing or the automation changed during execution, check **Get** before retrying.

#### Delete a DM automation

**DM Automation → Delete** archives the selected automation. Choose it from the list or use **By ID**. The node sends one request per input item, so filter the input to the intended automations first. Only use this action when deletion is explicitly requested.

New runs stop. Existing runs can continue and messages already queued can still send. Blotato skips follow-ups whose delay has not elapsed.

Save the returned `id`. The automation disappears from **Get Many** but remains available in **Get → By ID**. Deleting the same ID again returns the archived automation. If deletion is unconfirmed, check Blotato before retrying. Both drafts and archived automations can show `isActive: false`.

To restore and publish, use **Update → By ID** with that ID and set **State** to **Publish**. Archiving the last live automation on an account frees its [DM slot](https://help.blotato.com/settings/billing-and-credits#dm-slots) without automatically lowering the bill. Publishing may incur an immediate charge if another slot is needed.

See [Delete DM Automation](https://help.blotato.com/rest-api-reference/dm-automations#delete-dm-automation) in the Blotato API guide.

### Pinterest boards

**Pinterest Board → Get Many** lists up to 250 boards owned by the selected [Pinterest account](https://help.blotato.com/platform-publishing/platforms/pinterest). Each item has a `name` and a string `id`. Keep the ID as text to preserve long IDs.

In **Post → Create**, choose Pinterest and an account, then search **Pinterest Board** by name or ID. **By ID** also accepts an expression such as `{{ $json.id }}` from a previous step. Filter multiple board results before posting unless you want a Pin on every board.

### User

**User → Get Usage** returns one [usage record](https://help.blotato.com/rest-api-reference/accounts/users) per input item for the authenticated user. It includes connected channels (`accounts`), contacts messaged this calendar month in UTC (`contacts`), the monthly contact limit (`contactsLimit`, a number or `unlimited`) and accounts with active DM automations (`dmAccounts`).

### Post history and published posts

Use **Post → Get Many** to [list posts](https://help.blotato.com/rest-api-reference/publish-post/list-posts) by status, platform, source and date. By default the window runs from seven days ago through seven days ahead. Check `state.type` before reusing the returned `id`. Scheduled rows carry schedule IDs, published rows carry published post IDs and failed rows carry failure IDs.

Use **Published Post → Get Many** to [search published posts](https://help.blotato.com/rest-api-reference/publish-post/list-published-posts) by text, platform or account ID. Choose newest or oldest first. Metrics are included when available. Both lists return one n8n item per post, up to **Limit** (50 by default). Enable **Return All** to fetch every matching page.

For one post, select **Published Post → Get** and choose a post from the searchable list or enter its ID. To look up each search result, connect **Get Many** to **Get**, choose **By ID** and use the expression `{{ $json.id }}`. The result includes the original publish request in `rawPost` when available.

### Telegram channels and groups

In **Post → Create**, choose Telegram and select the connected channel or group under **Account**. Each destination has its own Blotato account ID. Add text, public media URLs or both. For a thread, add replies manually or use **From Data** with an array of posts.

Each message supports up to 4,096 characters of text or a 1,024-character caption with up to 20 images and videos. Blotato splits more than 10 attachments into two albums. Formatting marks count toward the limit, and emoji and full-width characters count twice.

Under **Options**, choose **Text Format** (HTML by default, Markdown or MarkdownV2), **Send Silently**, **Protect Content** or **Disable Link Preview**. Link previews apply to text-only messages. See [Telegram publishing requirements](https://help.blotato.com/platform-publishing/platforms/telegram) for formatting and media limits.

### Google Business Profile

In **Post → Create**, choose **Google Business** and select an account. Choose a connected **Location** or enter its full ID, such as `accounts/123/locations/456`. Add text (up to 1,500 characters, counting emoji and full-width characters twice) and optionally one public JPEG or PNG image.

- **Update** is the default. To add a button, choose **Options → Add Option → Button**. Enter a destination URL unless you choose **Call Now**, which uses the profile phone number.
- **Event** also supports a button. Add a title and the start and end dates (`YYYY-MM-DD`) and times (`HH:mm`) at the business location. **Scheduled Time** controls when the post publishes separately.
- **Offer** uses the same title and date fields. Under **Options**, add a coupon code, redemption URL or terms as needed.

See [Google Business Profile requirements](https://help.blotato.com/platform-publishing/platforms/googlebusiness) for image limits and hotel restrictions.

### Discord channels

In **Post → Create**, choose Discord. Select the server under **Account**, then select a connected **Channel** or enter its numeric ID as a string. If the channel is missing, check the bot's permissions and connect it in [Blotato Accounts](https://my.blotato.com/accounts).

Add text, public media URLs or both. Each message can contain up to 2,000 characters and 10 images or videos combined. Blotato counts emoji and full-width characters twice. See [Discord publishing requirements](https://help.blotato.com/platform-publishing/platforms/discord) for file size and permission limits.

For forums, enter a **Forum or Thread Title** of up to 100 characters. In text and announcement channels, this field names the thread and defaults to **Thread**. Add replies manually or pass an array through **From Data**. Each reply needs text or media. Verify replies separately because the first post can succeed even if a reply fails.

### Slack channels

In **Post → Create**, choose Slack and select the workspace under **Account**. Choose a connected **Channel** from the list or enter its ID, such as `C0123456789`. Send text, images or both. Blotato does not support video posts to Slack.

If the channel is missing, connect it in [Blotato Accounts](https://my.blotato.com/accounts). For private channels, invite the Blotato app with `/invite @Blotato` in Slack first.

### YouTube thumbnails and playlists

In **Post → Create**, choose YouTube and select a channel. Under **Options → Add Option**, choose either or both fields.

- **Playlist Names or IDs** lets you choose up to five playlists from the channel or use an expression that returns an array of playlist IDs, such as `{{ $json.playlistIds }}`.
- **Thumbnail URL** accepts a public link to a JPEG or PNG image up to 2 MB. Your verified YouTube channel must have custom thumbnails enabled.

Leave both options empty to keep the usual upload behavior.

### Facebook Stories

In **Post → Create**, choose Facebook and select a Page. Set **Options → Media Type** to **Story** and provide exactly one image or video URL. You can schedule the Story for a specific time or use the next free slot.

For new feed videos, choose **Reel**. **Video (Legacy)** preserves the value in older workflows, but Facebook no longer supports regular feed videos. Omit Media Type for text and image feed posts.

### Instagram Trial Reels

In **Post → Create**, choose Instagram and provide one video. Under **Options → Trial Reel**, choose **Manual** to decide when to share the Reel with followers or **Automatic** to let Instagram decide based on performance. Both show the Reel to non-followers first. Leave the option off for regular posts, Reels and Stories.

### Scheduled Post

Use **Get Many** to list future posts in chronological order. **Get**, **Update** and **Delete** accept a post from the list or its schedule ID. The submission ID returned by Post Create is a separate identifier.

- **Update** changes the time, main post content or both. Select only the fields you want to replace. Selecting Media URLs and leaving it empty removes all media from the main post. Platform settings and thread replies are preserved.
- **Delete** removes the scheduled post and cancels its publishing job. Each input item runs the action once. Filter the list to the intended post before connecting it to Update or Delete.

### Schedule Slot

**Get Many** lists recurring weekly times in UTC. **Create** adds one slot per input item. Select one or more platforms and optionally specify the account and subaccount for each.

- **Update Targets** replaces the full destination list while keeping the original time. Include every destination you want to keep.
- **Delete** removes an unused slot. If upcoming posts still use it, Blotato rejects the deletion and leaves those posts scheduled.
- **Find Next Available** returns `slotId` and `slotTime` without reserving a slot. Set the account and subaccount filters to include account-specific slots. Map `slotTime` to Scheduled Post → Update → Scheduled Time to move one post to that time.

### Source Extraction
Extract content from various sources using the Source resource. This is useful for repurposing content from different platforms.
- **Operations**:
  - **Create**: Submit a source for content extraction (async processing)
  - **Get**: Retrieve extracted content by source ID
- **Source Types**:
  - **URL** (default): Paste any URL and the type is auto-detected. Supported URL types:
    - YouTube: Extracts video transcript
    - TikTok: Extracts video content
    - Article: Extracts web article text
    - PDF: Extracts document text
    - Audio: Transcribes audio files
  - **Text**: Raw text content with optional AI transformation
  - **AI Research**: AI-powered research query (powered by Perplexity)
- **Optional Instructions**: AI instructions to transform extracted content (e.g., "Summarize in 5 bullet points for Instagram", "Translate to Spanish"). Leave blank for raw source content.
- **Async processing**: Create returns a source ID; use Get to poll for extracted content

## Credentials

1. Open [Settings → API / MCP](https://my.blotato.com/settings/api) in Blotato and select **Copy API Key** under **Blotato API Key**.
2. In n8n, create a **Blotato API** credential. Paste the key into **API Key**, leave **Blotato Server** at its default and save.
3. To publish or read an inbox, connect the relevant account in **Settings → Accounts** in Blotato.
4. Run **Billing → Get Credit Balance** to confirm the account email before using any action that publishes content, sends messages or spends credits.

Keep the key in the n8n credential. Never paste it into workflow parameters or share it in an exported workflow.

If a picker returns no results, check the selected account and its connections in Blotato. For an API key error, update the **Blotato API** credential in n8n. For a permissions error, check the account’s access and plan in Blotato.

## Compatibility

This package requires Node.js 20.15 or later. For self-hosted n8n, also follow the Node.js requirements of your n8n version. The actions and polling triggers were tested locally with n8n 2.50.20.

## Usage

### Example: AI Video to Multi-Platform Publishing

1. **Create AI video/carousel** using the Video resource where you select a template
2. **Wait for generation** by checking status with Video Get operation
3. **Publish to multiple platforms** using the Post resource with the generated media URL
4. **Check post status** using Post → Get Status to verify successful publishing

### Example: Upload and Publish

1. **Upload your media** using the Media resource and Upload operation
2. **Publish to multiple platforms** using the Post resource and Create operation
3. **Track publishing progress** using Post → Get Status with the submission ID

### Example: Extract YouTube Transcript and Repurpose

1. **Submit YouTube URL** using Source Create with the URL source type (auto-detects YouTube)
2. **Poll for extraction** using Source Get with the returned source ID
3. **Use extracted transcript** to generate new content with AI or repurpose for other platforms

### Tips

- **Video Templates**: Browse available templates at [Blotato Templates](https://my.blotato.com/videos/new)
- **Rate Limits**: Blotato has a rate limit of 10 media uploads per minute
- **Media Requirements**: Each platform has specific [media requirements](https://help.blotato.com/api/media)
- **Scheduling**: Use the `scheduledTime` parameter to schedule posts in ISO 8601 format, or enable `Schedule Next Free Slot` to automatically schedule posts in the next available time slot
- **Instagram Collaborators**: Add up to 3 Instagram usernames as collaborators on your posts
- **Debugging**: To view all your API requests, responses, and error messages, go to your [Blotato API Dashboard](https://my.blotato.com/api-dashboard)
- **Error Handling**: The node supports n8n's error output paths - use "Continue (using error output)" to handle errors gracefully

## Resources

* [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)
* [Blotato API Reference](https://help.blotato.com/api-reference)
* [Blotato Help Center](https://help.blotato.com)

## About Blotato

Blotato is your all-in-one AI content engine to create and distribute social media posts. It solves the problem of producing and distributing high-quality content consistently while growing on multiple platforms, without paying for multiple tools that don't integrate with each other.

### Key Features
- **Multi-Platform Publishing**: Schedule and publish to all major social platforms
- **Viral Templates**: Create social media videos and carousels using prebuilt viral templates
- **Access to AI Models**: Access the leading AI image and video models, all in one unified tool
- **Content Remixing**: Transform content between platforms (e.g., YouTube videos to LinkedIn posts)

### Who is Blotato For?
- Solopreneurs
- Content creators
- Small business owners
- Social media marketers
- Digital marketing agencies

## Support

For issues and feature requests related to this n8n node, please use the [GitHub issue tracker](https://github.com/Blotato-Inc/n8n-nodes-blotato/issues).

For Blotato-specific questions, visit [Blotato Help Center](https://help.blotato.com/).

## Releasing to npm

The [release workflow](https://github.com/Blotato-Inc/n8n-nodes-blotato/blob/master/.github/workflows/publish.yml) checks pull requests to `master`. Publishing requires a separate manual run.

Before the first release, restrict the GitHub environment `npm` to `master` and configure Blotato's release approvers. In the [npm trusted publisher settings](https://docs.npmjs.com/trusted-publishers/) for `@blotato/n8n-nodes-blotato`, authorize GitHub Actions for owner `Blotato-Inc`, repository `n8n-nodes-blotato`, workflow `publish.yml` and environment `npm`. No npm token is needed.

1. Update the version in both `package.json` and `package-lock.json` in the release PR. Merge after review and successful checks.
2. In **Actions → Check and publish Blotato**, select **Run workflow** on `master`. Enter the exact package version without a leading `v`.
3. Review the commit and approve the deployment in the `npm` environment. The workflow publishes the checked tarball with [npm provenance](https://docs.npmjs.com/generating-provenance-statements/).
4. Run `npx @n8n/scan-community-package @blotato/n8n-nodes-blotato@VERSION` with the released version. Confirm the provenance and source checks pass, then check the version and verification status in [n8n](https://n8n.io/integrations/blotato/).

## Development

- Install n8n (if you want faster development and don't wanna use docker)

```sh
npm i -g n8n
```

- Create necessary directories

```sh
export N8N_BLOTATO_WORKDIR=$HOME/dev/n8n-blotato-work
mkdir -p $N8N_BLOTATO_WORKDIR/n8n-selfhost
cd $N8N_BLOTATO_WORKDIR
git clone git@github.com:Blotato-Inc/n8n-nodes-blotato.git
```

- Build the custom node code

```sh
cd $N8N_BLOTATO_WORKDIR/n8n-nodes-blotato
npm i
# rebuilding the code and n8n restart is required
# on every change
npm run build
```

- Run locally with `n8n` npm package

```sh
export N8N_BLOTATO_WORKDIR=$HOME/dev/n8n-blotato-work
export N8N_CUSTOM_EXTENSIONS=$N8N_BLOTATO_WORKDIR/n8n-nodes-blotato
n8n
```

- Or, alternatively, start n8n instance docker instance (might be slower than native)

```sh
export N8N_BLOTATO_WORKDIR=$HOME/dev/n8n-blotato-work

docker run -it --rm --name n8n -p 5678:5678 \
           -e N8N_CUSTOM_EXTENSIONS=/mnt/custom-nodes/n8n-nodes-blotato \
           -v $N8N_BLOTATO_WORKDIR/n8n-nodes-blotato:/mnt/custom-nodes/n8n-nodes-blotato \
           -v $N8N_BLOTATO_WORKDIR/n8n-selfhost/data:/home/node \
           docker.n8n.io/n8nio/n8n
```

- NOTE: When you create Blotato API credentials, use http://127.0.0.1:8000 to avoid ipv6 issues
