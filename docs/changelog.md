# Release Changelog

This changelog is written for product-facing release notes. Release dates are based on Git tag creation dates.

## v2.12.0 - 2026-12-16

- **Preserved Telegram formatting throughout ride creation and editing.**
  Meeting points, organizer names, and additional information now retain supported Telegram formatting, links, mentions, custom emoji, and native date/time elements. Additional information also supports rich blocks such as lists, quotations, code, headings, tables, maps, formulas, and photos. Formatting works across wizard input, parameter commands, and AI Write, and survives saving, duplication, publication, and synchronized updates. Existing plain-text rides remain supported.

- **Added multiline command parameters.**
  Creators can put multiline field content between `<<` and `>>` markers instead of squeezing it onto one line. Rich blocks in additional information can be supplied between separate `info: <<` and `>>` paragraphs. English and Russian bot help now explain formatting and multiline input with examples.

- **Made ride previews more consistent with published announcements.**
  Previews preserve rich content and use shared rendering with announcements. Wizard category and ride-setting defaults are applied before refreshing the preview, including skipped category steps. Section spacing and wizard layout were refined, with coverage for rich-content size limits and multiple starting points.

- **Improved date handling in rich input and AI flows.**
  Telegram date/time input retains its intended ride date, while dates appearing inside rich notes no longer get mistaken for the ride's start time by AI Write.

- **Fixed multi-platform Docker dependency installation.**
  Docker builds install temporary native compilation tools so production dependencies can be installed on both AMD64 and ARM64, then remove the tools from the resulting image.

## v2.11.2 - 2026-12-14

- **Added Google Gemini support for AI ride creation and editing.**
  `/airide` can now use Google Gemini or Claude, selected through bot configuration, while preserving the existing user workflow. AI request diagnostics and automated coverage were expanded to help identify configuration, provider, and response errors.

## v2.11.1 - 2026-10-26

- **Preserved multiline meeting points in wizard previews.**
  Line breaks within meeting-point descriptions now remain visible in ride previews, including descriptions of individual starting points.

- **Kept announcements synchronized after permission errors.**
  Failed announcement updates caused by insufficient Telegram permissions no longer remove those messages from tracking. Once permissions are restored, later ride updates can synchronize the announcements again.

- **Improved operational diagnostics.**
  Application logs now use structured records with detailed exception information. Optional Telegram conversation diagnostics include readable Rich Message content, ride references, source-message context, API timing, and error details to help investigate delivery and synchronization issues.

## v2.11.0 - 2026-10-04

- **Made Google Maps links more readable in ride text.**
  Google Maps URLs in meeting points, multiple starting points, and additional information now appear as compact clickable `[Google Maps]` labels in announcements and previews. Both short `maps.app.goo.gl` links and full `google.com/maps` links are supported. Original destinations and stored text are preserved.

## v2.10.1 - 2026-10-04

- **Expanded bot help for multiple starting points.**
  English and Russian `/help` now explain repeated `meet:` parameters, S1–S5 wizard input with examples, participant selection, and how choices behave when joining, receiving approval, updating, or duplicating a ride. This release updates help without changing ride behavior.

## v2.10.0 - 2026-10-04

- **Added optional pace groups with participant selection.**
  Rides can offer up to five groups (A–E) with separate average moving and cruising speeds. Groups work in parameter commands, wizard and AI flows, and Strava imports. Joined participants, thinking users, and pending applicants can choose a group; announcements and participant lists show membership and counts by group. Choices survive joining and application approval, while removed groups clear affected selections. Participant capacity remains shared across the ride.

- **Added multiple starting points.**
  Creators can specify up to five locations through repeated `meet:` parameters, marked wizard input, or AI descriptions. Announcements display S1–S5 locations with selection buttons, and participant names show their chosen start. Choices survive joining and approval; removing a location clears affected choices. Existing single-location and multiline meeting descriptions remain supported.

- **Introduced creator approval for participation.**
  Optional moderation can be enabled per ride or as a default for new rides. Participants apply through the announcement, and creators accept or reject applications from private notifications. Applicants receive private decisions when reachable. Only accepted participants occupy places and gain access to an attached group; full rides keep applications pending. Withdrawal and decisions clean up application messages, and rejected users may apply again. Moderation notifications are independent of ordinary participation notification preferences.

- **Added configurable participant limits.**
  Creators can set a limit from 0 to 1000 in settings or command parameters, with 0 meaning unlimited. Only joined participants count, including a joined creator. Limits are enforced for both direct joins and application approvals, including concurrent requests. Lowering a limit preserves existing participants. Announcements show capacity, and the settings dialog updates in place and removes temporary input messages.

- **Added creator-controlled participant exclusion.**
  `/declineparticipant` opens a paginated participant menu from a ride ID or a reply to an announcement. Exclusion moves the selected user to Not participating, refreshes announcements, removes access to an attached group, and sends a private notice when possible. Pending application messages are also cleaned up. Excluded users may join or apply again.

- **Added Telegram coordination chat links.**
  Creators can supply a public chat or invite link through the `chat:` field, wizard, or AI flows. The link appears in ride announcements and can be changed, cleared, or copied when duplicating a ride. Chat links are validated separately from managed group attachment and do not change participant access automatically.

- **Added scoped announcement removal with `/unshareride`.**
  After confirmation, creators can remove all public announcements from private chat, announcements in the current chat or topic, or one announcement by replying to its original or identifiable forwarded copy. Authorized reposters can remove their own announcements. The ride itself and private cards are preserved, and partial deletion failures are reported without losing tracking for messages that remain.

- **Closed participation and lifecycle actions for archived rides.**
  Rides become archived one hour after their start. Participation changes, application decisions, publication, cancellation, and resumption are then blocked. Content editing requires rescheduling to a future start time in the same update; administrative settings remain editable. Lifecycle checks also guard writes that cross the archive boundary during an operation.

- **Improved reliability across merged ride features.**
  Concurrent participation changes and attached-group side effects are serialized per ride and user within one bot process. Announcement tracking and settings patches use atomic updates, and transient announcement update failures retain tracking and produce accurate feedback. Publication destinations now provide clearer labels and chat links. English and Russian help cover the new features, with command examples rendered as Telegram code.

- **Made storage selection explicit and refreshed dependencies.**
  `STORAGE_DRIVER` now selects `mongodb` (the default) or `memory` independently of `NODE_ENV`; local development without MongoDB must explicitly select `memory`, whose data is lost on restart. A database migration initializes participation approval as disabled for existing rides and user defaults. Runtime and development dependencies were updated, and scenario, concurrency, Mongo query-contract, and Telegram E2E smoke coverage was expanded.

## v2.9.0 - 2026-10-01

- **Added GetGPX route support.**
  GetGPX track links are now recognized across ride creation, editing, and Strava event imports, with automatic route labels. The bot retrieves distance and estimated riding time from the GetGPX API when available.

## v2.8.1 - 2026-09-22

- **Preserved multiline ride details in Rich Message announcements.**
  Line breaks entered in ride titles, organizer names, meeting points, and additional information now remain visible in published and synchronized ride announcements.

## v2.8.0 - 2026-09-03

- **Added one-tap publishing to recent chats and topics.**
  Ride creators can now open a publication menu from their private ride card and send the announcement to one of their five most recently used destinations. The menu shows where the current ride is already published, links to existing announcements, and preserves the configured per-destination announcement limits.

## v2.7.0 - 2026-09-01

- **Introduced richer Telegram presentation across the bot.**
  Ride announcements, ride lists, settings, help, and onboarding now use Telegram Rich Messages for clearer structure and more compact, readable layouts. Ride announcements also include category-specific teaser images where available.

- **Added private calendar export with `/calendar`.**
  Users can download an iCalendar file containing their upcoming rides and import it into compatible calendar apps. Exported events include ride timing, location, route details, and other useful context from the ride.

- **Added a persistent main menu for common actions.**
  Private chats now offer quick-access buttons for creating a ride, viewing rides, opening settings, and getting help, making the bot easier to navigate without memorizing commands.

- **Added `/plannedrides` for discovering upcoming rides.**
  Users can browse future rides they created, joined, or are considering in a single chronological view, with expired rides excluded automatically.

- **Improved organizer and ride-query reliability.**
  Self-referencing organizer values are now resolved consistently in ride creation and editing flows, and storage errors encountered while loading a creator's rides are surfaced instead of being mistaken for an empty result.

- **Updated the application runtime and dependencies.**
  Production, development, and CI environments now use Node.js 24 LTS, with direct dependencies refreshed and dotenv logging behavior preserved.

## v2.6.0 - 2026-08-27

- **Distinguished average moving speed from cruising speed.**
  Rides can now store and display these as separate values throughout parameter commands, wizard flows, AI creation and editing, duplication, storage, and Strava imports. Speed validation was tightened, and Strava speed-based pace groups now populate cruising speed instead of being presented as a full-route average.

- **Added configurable participation notification levels.**
  Ride creators can choose whether private notifications cover every participation status change or only changes to confirmed membership. The preference is available in user settings, works with existing per-ride notification controls, and is resolved when debounced notifications are delivered so recent setting changes take effect immediately.

- **Allowed repeated ride announcements within a bounded chat or topic history.**
  `/shareride` can now repost the same ride in a chat or forum topic instead of rejecting every duplicate. The bot keeps a configurable number of synchronized announcements per chat/topic scope and removes the oldest tracked message when the limit is reached.

- **Made date parsing stricter and independent of the server process timezone.**
  Ride dates now resolve consistently in the configured timezone even when the host uses a different timezone or crosses daylight-saving boundaries. Ambiguous partial inputs and dates without an explicit time are rejected instead of being silently interpreted with unintended defaults.

- **Added optional Telegram conversation debug logging.**
  Operators can enable structured inbound and outbound Telegram message logging with `DEBUG_TELEGRAM_MESSAGES`, including redaction and bounded payload handling designed to make conversation-flow diagnostics safer and more useful.

## v2.5.0 - 2026-04-27

- **Imported rides from Strava club events with `/fromstrava`.**  
  Users can paste a Strava club group event URL and let the bot create a ride from the event data. The import fills title, date, meeting point, category, route links, distance, duration, pace-derived speed range, organizer, and additional info. Re-importing the same event by the same user updates the existing ride across all chats instead of creating a duplicate.

- **Made attached ride groups more discoverable and easier to join.**  
  Attached Telegram groups now get renamed to the ride title and date, ride messages show a prominent group-chat notice, and participants can request a single-use invite link with `/joinchat #rideId` in private chat. Attach and detach flows update existing ride messages so the group-chat instructions appear and disappear consistently.

- **Added support for multiple route links per ride.**  
  Rides can now store an ordered list of route links with optional custom labels, covering use cases like Strava plus Komoot, short and long variants, or backup routes. Multi-route input works in parameter mode, wizard flows, AI mode, Strava imports, and message rendering while preserving compatibility with older single-route rides.

- **Improved AI ride creation and editing.**  
  `/airide` now enriches previews with route-derived distance and duration, supports update mode from a reply to a ride message, understands multiple routes, and handles organizer data more cleanly so self-references are not shown as awkward organizer names.

- **Added creator auto-participation for new rides.**  
  Ride creators are added as initial participants when they create a ride, including rides created through the wizard and Strava import. This makes the participant list match the expected real-world state without requiring creators to join their own rides manually.

- **Added private ride management buttons for creators.**  
  Creator-owned ride messages in private chat now include owner-only actions for editing, duplicating, deleting, cancelling or resuming, listing participants, and opening settings. These controls are hidden from non-creators and from group/shared ride messages.

- **Introduced user defaults and per-ride settings with `/settings`.**  
  The bot now has a first-class settings model. Users can configure defaults for future rides, and creators can configure individual rides. The first settings include participation-change notifications and repost permissions, with existing notification data migrated into the new ride settings structure.

- **Added repost permission controls for `/shareride`.**  
  By default, only the ride creator can repost a ride, but creators can allow other users to repost via ride or user default settings. Duplicating your own ride preserves its settings, while duplicating someone else's ride applies your own defaults.

- **Fixed several ride sharing, group, and message update edge cases.**  
  The bot now prevents attaching one group to multiple rides, shows command-specific usage for group commands, preserves each message's audience and language during updates, and keeps creator-private messages from losing creator-specific UI after refreshes. Wizard cancel messages and AI preview edge cases were also cleaned up.

- **Expanded real Telegram end-to-end testing and agent documentation.**  
  A full Telegram E2E smoke layer was added for critical real-platform flows such as message delivery, edits, callbacks, and wizard journeys. Project documentation was reorganized around agent-facing architecture, coding, and testing guidance.

- **Updated bot help for the new feature set.**  
  The in-bot `/help` text now covers Strava import, multiple routes, `/settings`, `/joinchat`, private creator buttons, and repost permissions. It is split into multiple Telegram-safe messages so the expanded help stays under platform length limits.

## v2.4.1 - 2026-04-06

- **Documented AI ride creation and editing.**  
  README, bot help, and the specification were updated to explain `/airide`, including natural-language creation, updating an existing ride with `/airide #rideId`, preview confirmation, and the AI dialog flow. This release focused on documentation rather than changing the product behavior introduced in v2.4.0.

## v2.4.0 - 2026-04-06

- **Added AI-powered ride creation and editing with `/airide`.**  
  Users can describe a ride in free-form text and have the bot extract structured ride fields, show a preview, and save the ride after confirmation. The command supports both creating new rides and editing existing rides with a `#rideId` prefix, while preserving unchanged fields in update mode.

- **Changed `/airide` into an iterative dialog.**  
  Instead of a one-shot parse flow, `/airide` now lets users refine the ride across multiple messages. The bot keeps one live preview message updated in place and validates required fields on confirmation, so users can add missing title or date details without restarting.

## v2.3.2 - 2026-03-19

- **Handled invite-link delivery when participants have not started the bot.**  
  If Telegram blocks the bot from sending a group invite link to a participant because the participant has not opened a private chat with the bot, the bot now sends the invite link to the ride creator instead. The creator can forward it manually, preventing participants from getting stuck outside the attached ride group.

## v2.3.1 - 2026-03-19

- **Required supergroups for group attachment.**  
  `/attach` now clearly requires a Telegram supergroup instead of attempting to work in regular groups where the needed platform behavior may be unavailable or inconsistent. Users get a specific message explaining the requirement.

## v2.3.0 - 2026-03-19

- **Added Telegram group attachment for rides.**  
  Ride creators can attach an existing Telegram group with `/attach #rideId` and unlink it with `/detach`. The bot verifies permissions, posts and pins the ride message in the group, and syncs group membership as people join or leave the ride.

- **Added debounced participation notifications for creators.**  
  Creators can opt in to private notifications when participants join, think, or skip. Notifications are debounced for 20 seconds, so quick status changes result in one final message instead of a burst of updates. Notification messages include a quick command snippet for turning them off.

- **Added live preview to wizard flows.**  
  The wizard now shows a separate ride preview message from the first step and updates it as fields are filled in. The confirmation step relies on the preview rather than a plain field list, making it easier to see what the final ride announcement will look like.

- **Improved wizard and message-update UX.**  
  Text input is silently ignored on button-only wizard steps, preventing accidental messages from disrupting the flow. The bot also suppresses harmless Telegram "message is not modified" errors during ride message updates.

## v2.2.2 - 2026-03-08

- **Moved Strava route parsing from HTML scraping to OAuth API integration.**  
  Strava route enrichment now uses authenticated API access instead of relying on brittle page scraping. The release added token storage, token refresh helpers, encryption utilities, and setup tooling for Strava OAuth.

- **Improved safety for Strava credentials.**  
  New configuration and encryption support make Strava token handling more explicit and safer. This reduces the chance that route parsing breaks due to website changes and avoids storing sensitive token material in plain form.

## v2.2.1 - 2026-03-07

- **Improved multilingual date recognition and display.**  
  The bot became better at understanding dates in multiple languages and displaying ride dates in the user's local language. The release also documented `DEFAULT_TIMEZONE` for clearer time handling.

- **Expanded route parsing across Komoot, RideWithGPS, and Garmin Connect.**  
  Komoot and RideWithGPS route/activity parsing were fixed, and Garmin Connect courses and activities were added. Wizard fields for distance and duration now show values parsed from route links when available.

- **Made speed input more expressive.**  
  Users can enter speed as a range, minimum, maximum, or average value. Ride messages now label this as average speed more clearly, and internal speed handling was refactored for consistency.

- **Fixed speed range updates.**  
  Updating a ride's speed range now correctly recalculates and stores the intended min/max values instead of leaving stale or inconsistent speed data behind.

## v2.2.0 - 2026-03-05

- **Added English and Russian localization infrastructure.**  
  User-facing text moved into an i18n layer with English and Russian locale files, covering commands, help, wizard prompts, errors, and message formatting. This prepared the bot for localized interactions and future language expansion.

- **Migrated ride categories to stable internal codes.**  
  Ride categories now use canonical internal codes while display labels are localized. A migration converts older stored category labels so existing rides continue to render correctly.

- **Strengthened testing and CI workflows.**  
  The test runner became devcontainer-aware, testing conventions were documented, behavior-oriented coverage was expanded, and CI checks were aligned around full-suite verification. This release laid groundwork for safer future feature work.

## v2.1.0 - 2025-10-06

- **Introduced three-state ride participation.**  
  Participation changed from a simple join/leave model to `joined`, `thinking`, and `skipped` states. Ride messages now show separate counts and sections for people who are joining, considering, or not interested.

- **Added `/listparticipants` for complete participant lists.**  
  Ride messages keep participant display compact by showing names inline and truncating long lists, while `/listparticipants` provides a full untruncated view for organizers and users who need the details.

- **Added database migrations for participation states.**  
  Existing rides with the old `participants` array are migrated into the new structured participation model. The release added a MongoDB migration framework and a migration script for the new participation schema.

- **Added a private sharing hint for ride creators.**  
  Creator-facing private ride messages now include a `Share this ride: /shareride #id` line, making it easier to repost without hunting for the ride ID. A follow-up fix ensured the line remains visible after ride updates.

- **Improved participant and ride message formatting.**  
  Participant names became easier to scan, long participant lists are summarized, and the route icon was updated to a clearer map symbol. These changes reduced visual noise in ride announcements.

## v2.0.1 - 2025-10-04

- **Improved onboarding through `/start`.**  
  The start message was rewritten into a clearer quick-start guide that explains the bot's core value, first steps, and where to find detailed help. The result is less overwhelming for new users.

- **Replaced `@botname` placeholders with the real bot username.**  
  Help and onboarding messages now resolve the bot's actual Telegram username for full command examples such as `/shareride@mybot`. This makes group-chat usage clearer and avoids copy-paste confusion.

## v2.0.0 - 2025-10-04

- **Renamed `/postride` to `/shareride`.**  
  The ride repost command was renamed to better match the user action: sharing an existing ride into another chat. The command menu, help text, README, specification, and handler naming were updated while preserving the same synchronized multi-chat posting behavior.

## v1.2.1 - 2025-10-04

- **Fixed test failures around application startup.**  
  This patch corrected `index.js` tests after the v1.2.0 refactoring work. It did not introduce user-facing bot behavior changes, but restored confidence in the automated test suite for the application entry point.

## v1.2.0 - 2025-10-04

- **Made private chat the default place for ride management flows.**  
  Wizard-based ride creation and most management commands were made private-chat-only by default, removing feature flags that previously controlled this behavior. This reduced noise in public chats and made the recommended flow clearer: create and manage rides privately, then share them into groups.

- **Refactored the ride wizard and command architecture for maintainability.**  
  The wizard was reorganized around declarative field configuration, and bot command wiring moved toward a centralized configuration model. Common command behavior was extracted into shared handler helpers, making future features easier to add consistently.

- **Centralized ride field processing and validation.**  
  Parameter parsing, validation, and duplicate ride field processing were pulled into shared utilities and service methods. This reduced duplicated logic across create, update, and duplicate flows and made error handling more consistent for power-user parameter mode.

- **Improved ride input ergonomics.**  
  Users gained human-readable duration input such as `2h 30m`, better parameter validation, inline category selection in the wizard, and clearer handling for optional fields. These changes made both wizard and text-command creation less brittle.

- **Improved ride message reliability across chats and topics.**  
  The bot became more robust at tracking ride messages posted across multiple chats and Telegram topics, cleaning up unavailable messages, and handling bot-name-qualified commands such as `/command@BotName`. Timezone handling and ride detail formatting were also improved.

- **Added organizer support and clearer ride details.**  
  Rides gained an organizer field, and ride details were reformatted into more logical groups for readability. This made ride announcements easier to scan and gave organizers a dedicated place in the ride data.

- **Added CI, coverage, and build pipeline improvements.**  
  GitHub Actions workflows, DockerHub publishing, manual workflow triggers, package lock tracking, and coverage reporting were added or strengthened. This release significantly improved project delivery infrastructure alongside product-facing changes.

## v1.1.0 - 2025-09-27

- **Established the core bike ride organizer experience.**  
  The earliest tagged release included the main ride lifecycle: create rides, update them, cancel or resume them, delete them, duplicate them, list your rides, and let participants join or leave through inline buttons.

- **Added multi-chat synchronized ride announcements.**  
  Rides could be created once and posted into multiple chats, with participant changes and ride updates synchronized across tracked messages. The bot also handled unavailable messages when chats, posts, or permissions changed.

- **Added wizard and parameter modes for ride creation and editing.**  
  Users could create and edit rides through an interactive step-by-step wizard or through multi-line text parameters. This supported both beginner-friendly guided input and faster power-user workflows.

- **Added route, date, duration, category, and timezone handling.**  
  The bot could parse route links from providers such as Strava, RideWithGPS, and Komoot, understand natural-language dates, format times with timezone awareness, parse durations, and classify rides by category.

- **Added production-ready Telegram and storage foundations.**  
  The project included webhook support, topic/thread support, MongoDB and in-memory storage implementations, HTML-safe message formatting, and a comprehensive Jest test suite. This created the foundation for the later 2.x feature work.

## 1.0.0 - 2025-03-04

- **Launched the initial bike ride organizer bot.**  
  This historical release predates the git tag history and is recorded from the original project changelog. It introduced the first version of the Bike Ride Organizer Bot with basic Telegram integration, command handling, storage foundations, and core ride management capabilities.
