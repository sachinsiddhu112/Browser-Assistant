# Page companion

This first slice adds a launcher and animated character to the existing page overlay. In the side panel, choose **More tools → Show assistant on page** to enable it in the current tab.

- The launcher remains visible when the side panel closes. Its menu shows the character or opens the side panel directly from a click.
- The character reacts to observed task phases with brief hand gestures. The animations respect reduced-motion preferences.
- Double-click the character, or choose **Move**, then drag it. Arrow keys and Enter provide keyboard positioning. Escape cancels the move.
- The tab retains character visibility and position during the browser session. Reload restoration is limited to the opted-in origin with a persistent Chrome host permission. Blocked and revoked pages lose the overlay.
- The overlay runs in the isolated extension context and uses a shadow root for styling. It has no message path for submitting tasks or approving effects.

## Follow-up implementation

Standalone typing, dictation, approvals, and cancellation require a shared task controller independent of the side panel. They are not wired into the page surface in this slice. Add character themes once the interaction controls share a stable state contract.

## Browser verification

Grant the test origin permission, enable the assistant on-page, and close the side panel. Verify the launcher remains, show the character, move it with both pointer and keyboard, and reopen the side panel directly from the launcher. Reload the same permitted origin and verify position and visibility. Check that a different origin does not inherit the companion, revoking permission removes it, and reduced motion disables hand animations.
