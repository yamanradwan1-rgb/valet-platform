# Issue #463 — owner-authorized history-only remediation

2026-11-27. Scope: only refs/heads/feat/issue-463-rating-comments, existing Draft PR #468. Historical synthetic staffAuthSessionId UUID (never printed), introduced e3047e32 in a Vitest stubDb-only test; runtime randomUUID() source correction fe0e599d. Independently reverified via W13 source review and GitHub source. Original redacted scan: generic-api-key, line 18. No actual issued credential evidenced.

Base: cc507a5b25779e12934a3ead846ceb2c8ddff16b
Old remote: a080dc0342ba8fe5e3eb0a2326ada8cc36e1eeaa
History-only new remote: 34288a29d912928db2c80198deddceeca5355059
Identical final Git tree: 0ab33926bfd23dae3f1e41d0fc64b4aee1a32072

Recovery: verified incremental Git bundle at local tmp/issue463-execution-evidence/issue463-pre-rewrite-a080dc03.bundle, requires exact base above; SHA256 31045dd44421bd82a926d2ca917dc90275ea102ebda28c833da3c6e8e00afbbe. git bundle verify PASS; bundle list-heads exact old ref. Local-only prior clean-history one-commit diagnostic recovered: c47a2262ce14adf1ee2b8f688607cb7b307618a2, tree identical to historical 55de2087. Did NOT publish squash preview. Reconstruction retains 45 logical commits, original author/committer metadata/messages; the exact corrected fixture blob replaced only in 26 affected intermediate trees. The old fixture-correction commit is now empty, intentionally preserved. All other intermediate trees unchanged. Final git diff --exit-code PASS; migrations and frozen prototype Git tree inventories byte-identical. No changes to historic 155 or added P2/P5 migration blobs. Complete PR range scanned with Gitleaks v8.30.1 and existing .gitleaks.toml: 44 nonempty commits scanned, zero findings. Official Gitleaks job 140702997074 on run 46057298719 PASS.

Normal Git authenticated transport, explicit --force-with-lease=refs/heads/feat/issue-463-rating-comments:a080dc0342ba8fe5e3eb0a2326ada8cc36e1eeaa. Remote before/after verified, main unchanged at base. No unrestricted force, tags, unrelated branch or scanner config changes. PR #468 remained Draft and unmerged. Original evidence remains attributed to original commits; mapped commits are tree-equivalent only where stated, not re-executed tests. Full exact candidate validation remains mandatory.

## Old-to-new commit mapping

| Original SHA | Rewritten SHA | Intermediate tree changed |
|---|---|---|
| 173674d334770262e5a54fd74f1a409c25d024f7 | 173674d334770262e5a54fd74f1a409c25d024f7 | False |
| 6478e3167b38450f2b019a82dd73682f53b64c7f | 6478e3167b38450f2b019a82dd73682f53b64c7f | False |
| 2736d4a6e941fcebb5e69d3358bcdbc83149a3e3 | 2736d4a6e941fcebb5e69d3358bcdbc83149a3e3 | False |
| 28211554407665c739d85ddecef21df4d1cfec00 | 28211554407665c739d85ddecef21df4d1cfec00 | False |
| 4b825ae4ed9aae3d37e1aa1dc755971a8fdf466e | 4b825ae4ed9aae3d37e1aa1dc755971a8fdf466e | False |
| 003c34caf94010c515ede5ae0369f330f17a8f94 | 003c34caf94010c515ede5ae0369f330f17a8f94 | False |
| b02cad5eca2011e6be415b6f078206e3615998c3 | b02cad5eca2011e6be415b6f078206e3615998c3 | False |
| 9cfc09ca1ecc151e10848bbf97a9da0cbe94f81e | 9cfc09ca1ecc151e10848bbf97a9da0cbe94f81e | False |
| 4a05e32bd682cde4981fe4898cdd4be8ab725bb6 | 4a05e32bd682cde4981fe4898cdd4be8ab725bb6 | False |
| 61f8e110346e6a2da6b7b3c766bf384b8e6bc15e | 61f8e110346e6a2da6b7b3c766bf384b8e6bc15e | False |
| 3ec16abaa91a6d2c8cab7e9ed56f7960b5e2e8fe | 3ec16abaa91a6d2c8cab7e9ed56f7960b5e2e8fe | False |
| e3047e32c12aafc1adc1a1c689ddb14dd89ee966 | e07f3c80308f2b987f5134b1147f730d345ef03b | True |
| e55a005d74fe7d0f1692e225fc593e5fa4c4b73a | 3469ebb400578f469800e063b859267ce05979f4 | True |
| 35925a884af16d9fa8a5847741157d2e9e2d1f64 | 5e6d9e9b09e9374f347889a9a4c7609fb5b655f7 | True |
| eaedc54f69d6cf03d655162e25c73ef2703a8a57 | 10d8058eac61dab9917a0181555a45617db8c3ea | True |
| 1726b348bb6c4273c501d74d7aea21714346fd79 | 519dc869fbdbf9c7d7207436d160a59509027b30 | True |
| 7148c74467c2b345d0c8a33bc72deffca14ad959 | 28e4ffa0a63ab4ad600434360850930b0d5a279f | True |
| 0db44c1d3f61f3b3951e3b98aede2f782a0b812e | 52d655d622eefcc2e79defa2e19f25eca82cef1c | True |
| 1c3998747c0cf2a0023ba5c2dc3cb2db76437a02 | 11fa26f5272486c12e401ce31e196a031105d647 | True |
| 37803c103acefdea8987bdf86dd56961fa17a841 | 447a96af5288968d3bbe194ad9251d4a6e7281b6 | True |
| e76983d77c51f35bd283c01be49a70e6488fc44f | df42862243e3e3203d0785a0819f57aeeee1d8c0 | True |
| 9803b37b304c3efb9ca6e8e06ba26a5af67839d7 | 3e7fb3abbbe8435ffe4c5d8e7c654d7b79b2a51c | True |
| 12c0f3db120146a5b7a5864bad93392ec1763326 | 7c6bed910ae607345b4dbfdb117d883ef89ed18d | True |
| 588500d62e143bc85dca39dbf643b9bbf32bf064 | b322fbaeacd23570450e7cec846f705509b63dfb | True |
| 3ed645d42ce1fba32734fe30a95f868963b67b64 | c819bac1339318b719278181cbb46b9d66ff353b | True |
| 60090bac1478cefdb149509db3c1b325b09e24ba | 3e070f9e50ff4fc96efd6a94b9accdeb45fc06e2 | True |
| 7cf1c99c94f40004fb360e1dadf0d556fe58af61 | 5061e272279f1430c5e4f330aa426290de77851d | True |
| 954f4d8343fbea17377a01fdd61dbcddb0703750 | 0aff1ffe6812f3fcbb223b10f6f56f8a1701aa3a | True |
| abc0439fd4c5a8771c446a0496a2fc95945285aa | 1e05be2381f5d4d84b70abc8e9cacae401aaacda | True |
| 4c59494d4bd7313c0ccae4e55ec0a817f7d7f568 | 0524619503a39ea1e7329c243a2dfae32cc265d4 | True |
| 6370a73576edccb93093e5b0df43f4e47d1d3543 | c5a3a3e9283bf1e1957a1bc8ab4af7d0611815c1 | True |
| 7af188fa9a1623c8ddb95cc54a753747b0f72e93 | 0176057608321e685c6c47bd470751e14d5dc4f9 | True |
| 0412badfff8cdbc7546c4468017b0ae053ccc4ed | e2679fd8c8c62e0f14460d1eac35988e351ef468 | True |
| 9d29828d57bf8e087f988b03268622908ad89249 | 6d55372f68908e1cd2a8cbdaa1b88ff3dec3197b | True |
| 6858555e357b7468b0445b27c7492df0ab674ba1 | 2e9c02c0122051e5d9e4593a2d285832fd55efa4 | True |
| d9e91088f3dfb153c98f0532deaa19cf434c5f62 | 8193c799e5ca6f0abab9274ab573293d3d0197ca | True |
| 64bcc9a1e4cd38bf85847d3aa11c236da5b97704 | 5bf35506ff5e874c45d79e0ace0a8e61eb863937 | True |
| fe0e599dfd6a209c31652679e0d82731bbd8cf1c | 22f1e88c89c4949938265b8098610bf88ae2491d | False |
| 9d4dc32596097a65e0287e629ba4db4ebf78d14c | aa7e068a8e796d800c53adc330bf542da453e4ad | False |
| 55de20876d0ba85152191365d753845291bd3d84 | 9c63302b24c5886d70c58de749068bb0ea3c7e76 | False |
| 9d21ef7997ca0d4615125e17baa7f10b01639904 | 641daedeef96d096c1e39fd5765693e54cd0c10b | False |
| acc311406fe2033f7fd73566547a3ba4b9e954d4 | b471830137d15c0e37ee0ea9fa9025236f1c05a4 | False |
| 585cde37e572295e887a2cef7ade41a57c2205a2 | 105d9e984a18c2bca418376177537bf5f0ae3e4e | False |
| ee62e8d1c5499b362e46733f6bf8bd08bec655a8 | be9caf7b4be16839bac7f1f39e9bddd5014065d8 | False |
| a080dc0342ba8fe5e3eb0a2326ada8cc36e1eeaa | 34288a29d912928db2c80198deddceeca5355059 | False |
