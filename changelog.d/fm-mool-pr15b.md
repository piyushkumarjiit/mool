type: added

Added SavedScreen (replacing the Saved placeholder tab) and RecentScreen (/recent route linked from Search Browse) sharing a common LocalWordList with N3 filter, A–Z/Recent sort, swipe-to-remove deferred until animation completes (preventing the react-native-web touch lock), M9 remove accessibility actions, Undo restoration, and M10 empty/offline/paused states. Theme (System/Light/Dark) and Show roman transliteration controls are left for follow-up PR 15c to stay within the 550-line PR cap.
