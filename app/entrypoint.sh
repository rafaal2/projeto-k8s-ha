#!/bin/sh
set -e

echo "Aguardando PostgreSQL em ${DB_HOST:-db}:${DB_PORT:-5432}..."
python -c "
import os, time, psycopg2
for i in range(60):
    try:
        conn = psycopg2.connect(
            dbname=os.environ.get('DB_NAME', 'restaurante_db'),
            user=os.environ.get('DB_USER', 'postgres'),
            password=os.environ.get('DB_PASSWORD', 'postgres'),
            host=os.environ.get('DB_HOST', 'db'),
            port=os.environ.get('DB_PORT', '5432'),
            connect_timeout=2,
        )
        conn.close()
        print('PostgreSQL pronto para conexoes!')
        break
    except Exception as exc:
        if i % 5 == 0:
            print(f'Aguardando DB ({i}/60): {exc}')
        time.sleep(1)
else:
    raise SystemExit('Timeout aguardando PostgreSQL')
"

python manage.py migrate --noinput
exec gunicorn meu_restaurante.wsgi:application --bind 0.0.0.0:8000 --workers 3 --access-logfile -
