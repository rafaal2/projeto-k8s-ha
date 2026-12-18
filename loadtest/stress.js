import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '15s', target: 20 },
    { duration: '45s', target: 40 },
    { duration: '15s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.05'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://172.19.158.210';

export default function () {
  const homeRes = http.get(`${BASE_URL}/`);
  check(homeRes, {
    'home 200': (r) => r.status === 200,
  });

  const apiGetRes = http.get(`${BASE_URL}/api/pedido/`);
  check(apiGetRes, {
    'api get 200': (r) => r.status === 200,
  });

  if (__ITER % 25 === 0) {
    const payload = JSON.stringify({
      usuario: { email: `carga-vu${__VU}@restaurante.local` },
      carrinho: [
        { nome: 'Parmegiana da Casa', quantidade: 1, preco: 45.9 },
      ],
      total: 45.9,
    });
    const postRes = http.post(`${BASE_URL}/api/pedido/`, payload, {
      headers: { 'Content-Type': 'application/json' },
    });
    check(postRes, {
      'api post 201': (r) => r.status === 201,
    });
  }

  sleep(0.1);
}
