// Not used by the demo. The connected host passes its current authenticated Supabase client.
// The caller never supplies user identity or role; the server owns those decisions.
export function makeSupabaseProbationAdapter(client) {
  if(typeof client?.rpc!=='function') throw new TypeError('Authenticated client required');
  return async function (op,payload={}) {
    const {data,error}=await client.rpc('coffee_probation_v1',{p_op:op,p_payload:payload});
    if(error) throw new Error('Không thể cập nhật. Hãy kiểm tra quyền hoặc tải lại trạng thái mới.');
    return data;
  };
}
