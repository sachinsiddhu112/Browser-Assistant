# Page companion

This first slice adds a launcher and animated character to the existing page overlay. In the side panel, choose **More tools → Show assistant on page** to enable it in the current tab.

- The launcher and character each have an independent close button. To restore the launcher, choose **More tools → Show assistant on page** again. The launcher remains visible when the side panel closes. Its menu shows the character or opens the side panel directly from a click.
- The character reacts to observed task phases with brief hand gestures. The animations respect reduced-motion preferences.
- Double-click the character, or choose **Move**, then drag it. Arrow keys and Enter provide keyboard positioning. Escape cancels the move.
- The tab retains character visibility and position during the browser session. Reload restoration is limited to the opted-in origin with a persistent Chrome host permission. Blocked and revoked pages lose the overlay.
- The white character card includes chat and microphone controls. Chat opens the editable command box. Dictation uses local Chrome speech recognition, and the transcript stays editable before sending.
- Send opens the side panel with a short-lived draft tied to the original tab and document. Choose **Use draft**, then **Run task**. Keep sensitive input in the extension side panel since the character is displayed on a website.
- The overlay runs in the isolated extension context and uses a shadow root for styling. It can hand off a draft and cannot execute commands or approve effects.

## Follow-up implementation

Standalone task execution, approvals, and cancellation require a shared task controller independent of the side panel. Dictation on pages that block Chrome speech or microphone access still needs the side panel. Add character themes once the interaction controls share a stable state contract.

## Browser verification

Grant the test origin permission, enable the assistant on-page, and close the side panel. Verify the launcher remains, show the character, move it with both pointer and keyboard, and reopen the side panel directly from the launcher. Reload the same permitted origin and verify position and visibility. Check that a different origin does not inherit the companion, revoking permission removes it, and reduced motion disables hand animations.
