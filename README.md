# Sleep Alarm

A web app that estimates light sleep from sound and motion, and rings within a chosen window before your latest wake time. Audio is analysed on the device and never recorded or sent.

Keep the page open and the phone plugged in and unlocked. Always set a backup alarm. This is an estimate, not a medical device.

## Watch detector accuracy

Tested on 25 usable nights from the PhysioNet `sleep-accel` dataset (Walch 2019, https://doi.org/10.13026/hmhs-py35), with simulated alarms and a 45 minute window. With settings chosen on other people, 75% of alarms landed in N1/N2 sleep or wakefulness, versus 65% for a random time in the window. The phone version uses sound and has not been checked against lab data.

Tests: open `test.html` in a browser.
