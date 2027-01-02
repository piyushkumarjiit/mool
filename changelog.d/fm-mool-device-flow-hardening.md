type: internal

The device-test runner now retries each Maestro flow up to three times after a clean app relaunch, instead of rerunning the whole suite once, and captures per-attempt screenshots, UI hierarchy, logcat, and Maestro debug output at the moment of failure.
