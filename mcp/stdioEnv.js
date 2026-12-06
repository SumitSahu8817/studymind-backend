// Ensures logger routes info logs to stderr before any other module loads during MCP stdio mode.
process.env.MCP_STDIO = 'true';
