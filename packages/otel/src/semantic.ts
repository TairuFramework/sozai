export const ZERO_TRACE_ID = '00000000000000000000000000000000'

export const ZERO_SPAN_ID = '0000000000000000'

export const AttributeKeys = {
  RPC_PROCEDURE: 'rpc.procedure',
  RPC_REQUEST_ID: 'rpc.request_id',
  RPC_TYPE: 'rpc.type',
  RPC_SYSTEM: 'rpc.system',

  HTTP_METHOD: 'http.method',
  HTTP_STATUS_CODE: 'http.status_code',

  NET_PEER_NAME: 'net.peer.name',
} as const
