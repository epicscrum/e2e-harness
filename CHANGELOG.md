# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Documentation and packaging metadata refinements (`.gitattributes`, `CODEOWNERS`, exact-pin
  install guidance, full export catalog) for human and AI developer consumers.

## [1.2.0]

### Added

- `@epicscrum/e2e-harness/gmail-inbox`: parameterised QA sign-up email helper
  (`buildQaSignupEmail`, `extractVerificationArtifacts`, `loadQaEmailConfig`,
  `waitForQaVerificationEmail`) for E2E flows that must read a real verification link or OTP.

## [1.1.0]

### Added

- 4-branch model support (`feature/*` -> `develop` -> `staging` -> `main`).
- `e2e-branch-guard` CLI and `./branch-guard` subpath export.
- `./preflight` subpath export with non-vacuous gate checks (`--require-tags`).

## [1.0.1]

### Fixed

- ESM file extensions and CI smoke gate for published package imports.
