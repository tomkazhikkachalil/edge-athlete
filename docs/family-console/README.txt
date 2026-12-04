EDGE ATHLETE FAMILY CONSOLE: DESIGN EXPORT
3 December 2026

WHAT IS IN THIS FOLDER
  README.txt         this file
  BUILD-GUIDE.txt    guardrails, build order, prompt to paste,
                     regression checklist
  SPEC.txt           full design spec, screen by screen
  images/            24 screenshots of every screen and key state
  design-reference/  the design mockup files, for exact values only

HOW TO USE IT
  1. Copy this whole folder into your repo at docs/family-console/
  2. Open the repo in VS Code and start Claude Code.
  3. Paste the prompt in BUILD-GUIDE.txt section 4, one phase at a
     time, starting with Phase 1.
  4. Review the file list Claude Code proposes before you OK it.
  5. Run the regression checklist after each phase.

NOTES
  - Everything is behind the family_console_v2 flag, so nothing
    changes for users until you switch it on.
  - Images use stand in fonts. Use the app's real fonts.
  - Nav bars and headers in the images are simplified. The app's real
    ones stay exactly as they are.
