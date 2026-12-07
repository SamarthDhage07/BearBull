.PHONY: db-up db-migrate db-seed db-reset test

db-up:
	docker compose up -d mysql

db-migrate:
	cd backend && python -m db.migrate --create-db

db-seed:
	cd backend && python -m db.seed

db-reset:
	docker compose down -v && docker compose up -d mysql

test:
	cd backend && pytest -v
