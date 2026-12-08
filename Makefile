.PHONY: format check

format:
	npx prettier --write .

check:
	npx prettier --check .
	npx eslint .
	npx tsc --noEmit
	npx vitest run
