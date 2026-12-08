.PHONY: format check

format:
	npm run format

check:
	npm run format:check
	npm run lint
	npm run typecheck
	npm run test
