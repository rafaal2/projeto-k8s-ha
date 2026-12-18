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

echo "Executando migrations com pg_advisory_lock..."
python -c "
import os, subprocess, psycopg2
conn = psycopg2.connect(
    dbname=os.environ.get('DB_NAME', 'restaurante_db'),
    user=os.environ.get('DB_USER', 'postgres'),
    password=os.environ.get('DB_PASSWORD', 'postgres'),
    host=os.environ.get('DB_HOST', 'db'),
    port=os.environ.get('DB_PORT', '5432'),
)
conn.autocommit = True
cur = conn.cursor()
cur.execute('SELECT pg_advisory_lock(20261215)')
try:
    subprocess.check_call(['python', 'manage.py', 'migrate', '--noinput'])
finally:
    cur.execute('SELECT pg_advisory_unlock(20261215)')
    cur.close()
    conn.close()
"
exec gunicorn meu_restaurante.wsgi:application --bind 0.0.0.0:8000 --workers 3 --access-logfile -
