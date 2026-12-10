# Inter

Inter Variable 4.001 by Rasmus Andersson — https://rsms.me/inter/ ·
https://github.com/rsms/inter

Licensed under the SIL Open Font License, Version 1.1 (https://openfontlicense.org).
Bundled so the Zen DS renders with the same font metrics as the Figma library
instead of depending on a locally installed Inter.

`InterVariable-latin.woff2` is a subset of `InterVariable.woff2` made with fontTools: Latin,
Latin Extended-A and Vietnamese characters plus common punctuation, currency and arrows, every
weight (100–900) and every OpenType feature, with the optical-size axis fixed at its default
(the shop never changes it). `style.css` uses it for those characters and the browser falls back
to the full file only for anything else, so most pages fetch about 100 KB of font instead of 360 KB.
