function errorHandler(err, req, res, next) {
  console.error('[Error]', err.message);
  console.error(err.stack);

  res.status(500).json({
    error: 'internal_server_error',
    message: '服务器内部错误',
    detail: process.env.NODE_ENV === 'development' ? err.message : undefined
  });
}

function notFoundHandler(req, res) {
  res.status(404).json({
    error: 'not_found',
    message: '接口不存在',
    path: req.path
  });
}

function requestLogger(req, res, next) {
  const start = Date.now();
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  
  res.on('finish', () => {
    const duration = Date.now() - start;
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.path} - ${res.statusCode} - ${duration}ms`);
  });
  
  next();
}

module.exports = { errorHandler, notFoundHandler, requestLogger };
