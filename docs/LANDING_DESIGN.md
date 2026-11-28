# NUEThub landing v0.3.1 — approved motion and palette

## Source of truth

The accepted visual reference is `reference/NUEThub_Landing_Concept.html`. The shipped page is actual React/TSX, not an iframe or an injected HTML document. The layout, typography, CSS, screen compositions, copy, responsive rules and scroll choreography were migrated from the accepted file. The older blue workspace reference is for layout only.

## Implementation

- `Landing.tsx` provides the navigation, hero, sticky product stage, preview dialog and closing section.
- `PreviewScreens.tsx` implements the five independent React screen components. Adaptive route, question selection/feedback, exam choice and flag are local React state. Preview numbers are illustrative, not learner or outcome data.
- `VocabularyPreview.tsx` owns 5/10-minute demo choice and flip/rating state. The actual Vocabulary workspace has its independent full practice flow.
- `useStoryMotion.ts` maps native scroll progress to a reversible timeline; transitions use transform/opacity, chip alignment and background interpolation. DOM refs are used for frame-level visual transforms, not for state or HTML creation. Only scene and adaptive boundaries update React state. The scroll listener is passive, and frames, observer, media-query listener and exam timer are cleaned up. Reduced motion removes the pinned animation and shows the screens in document flow.
- `landing.css` is scoped to the marketing surface. Workspace rules are isolated so there are no class collisions. Both share the same locally bundled Inter font.

## Brand

| Role | Color |
|---|---|
| Primary | #244D3C Forest Green |
| Secondary accent | #A5B58D Muted Olive |
| Marketing and app page background | #F5F4EE Warm White |
| Text | #18241E Charcoal |
| Dark header | #1B2D23 |
| Dark-mode accent | #B8CCA5 |

Workspace hierarchy, card sizes, navigation, features and data models remain unchanged. All prior blue/purple selected-state accents have been mapped to sage/forest colors. Error and warning colors remain semantically distinct. The light app background and white surfaces differ intentionally for readability.

## Routing

The root route shows the landing. Header Explore the app and the final Explore NUEThub CTA open the real student workspace at `#workspace`. The hero Try the preview button opens the existing demo scene selector; it also has a direct workspace link. The earlier standalone HTML had only the selector because it had no actual workspace. Browser Back returns to the marketing page. The `/workspace` route also remains supported.

## Limits

No production auth, live analytics, subscription, new exam content or backend work has been added. Preview data is isolated from workspace data. No official score or admission claims. For the future backend sequence, follow BACKEND_HANDOFF.md.

## v0.3.1 motion refinement

The visual playhead eases toward native scroll position using elapsed frame time (92ms damping constant, 65ms at endpoints); it settles exactly and reverses without overshoot. Scene headings share a stable grid, with continuous quintic easing. Incoming screens dissolve over the outgoing screen rather than both fading to the background. The stage tone and scroll indicator use opacity/transform. Geometry is cached and remeasured on resize/font readiness, not every frame. No wheel/touch interception or extra motion dependency. The reduced-motion fallback remains static.
