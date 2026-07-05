# Changelog

All notable changes to ATRI Chat are documented in this file.

This project follows Conventional Commits. Use commit scopes such as `feat(settings): ...`, `fix(save): ...`, and `docs(readme): ...`; run `npm run changelog` before release commits to refresh the `Unreleased` section from Git history.

## [Unreleased]

### Added

- Save slot management: rename, delete, lock, and favorite regular save slots.
- Conversation diary with real-time timestamps and long-memory snapshots.
- Quick access to long memory and diary from the in-game shortcut bar.
- Shortcut visibility settings for memory and diary buttons.
- Host shutdown API for the in-game exit flow.
- Lightweight topic-based recall for long-memory and diary snippets during chat.
- OneBot 11 compatible QQ bot webhook with recent-save memory context and QQ save commands.
- Optional NapCatQQ auto-launch when QQ chat is enabled.
- Dedicated QQ chat save state with manual and 10-minute automatic persistence.
- Optional QQ proactive chat scheduler with idle checks, quiet hours, daily limits, and per-session toggle commands.

### Changed

- Settings close flow now prompts to save or discard unsaved changes.
- Title-screen Load opens a read-only Load view and returns directly to the title screen.
- Shortcut bar options are reduced to essential actions.
- Visual preview entry layout is unified across title, Live2D, and dialog settings.
- Diary entries are rendered as character-style diary descriptions instead of raw memory dumps.
- Diary writing now uses a multi-paragraph first-person style inspired by daily visual-novel diary entries.
- Diary entries are generated asynchronously through the chat model with a local template fallback.
- Diary writing is organized as one merged entry per day, with important dialogue emphasized and light chatter folded away.
- Save and quick-save entries now carry independent diary snapshots.
- Recent diary memories are injected into chat context for more continuous replies.
- Long memory now separates AI self profile, user profile, and other character profile fields.
- Long dialogue text now slides by keeping the latest visible lines instead of jumping through discrete pages.
- Save data is only written by explicit user actions such as S, QS, or choosing a save slot.
- QQ save commands now write to a dedicated QQ save instead of regular SAVE slots.

### Fixed

- Dialog layout preview now renders the actual game dialog while editing.
- Save/load page now opens on the page containing the latest regular save.
- Diary wording is shorter and follows the active character style more closely.
- Diary entries no longer include mechanical “next response reference” wording.
