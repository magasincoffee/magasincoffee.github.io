// Inject a Supabase client that is already authenticated. This module is not used by the demo.
const supported = new Set(['READ','RECEIVE_CENTRAL','DISPATCH_TRANSFER','RECEIVE_TRANSFER','SET_RECIPE','COUNT']);
export function fromRpc(client) {
  return {async act(op,payload={}) {
    if(!supported.has(op))throw Error('Không hỗ trợ thao tác này trên dữ liệu thật.');
    const {data,error}=await client.rpc('coffee_inventory_trial_v1',{p_op:op,p_payload:payload});
    if(error||!data)throw Error('Không tải hoặc lưu được kho. Kiểm tra quyền và thử lại.');
    return data;
  }};
}
