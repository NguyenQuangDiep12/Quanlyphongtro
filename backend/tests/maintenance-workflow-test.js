// Integration regression checks for the equipment damage workflow.
// Requires a migrated database and a running API seeded with chutro/nhanvien1.
const BASE = process.env.API_URL || 'http://localhost:3000/api';
let passed = 0;
let failed = 0;

async function call(token, method, path, body) {
  const response = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}
function check(name, condition, detail = '') {
  if (condition) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.error(`  FAIL ${name}${detail ? `: ${detail}` : ''}`); }
}
async function login(username) {
  const result = await call(null, 'POST', '/auth/login', { username, password: '123456' });
  return result.data.token;
}

(async () => {
  const owner = await login('chutro');
  const staff = await login('nhanvien1');
  if (!owner || !staff) throw new Error('Could not log in using seeded test accounts');

  const [rooms, tickets, equipments] = await Promise.all([
    call(staff, 'GET', '/rooms'), call(staff, 'GET', '/maintenance'), call(staff, 'GET', '/equipments'),
  ]);
  const open = new Set(tickets.data.filter((t) => ['REPORTED', 'PENDING_APPROVAL', 'APPROVED', 'IN_PROGRESS'].includes(t.status)).map((t) => `${t.room_id}:${t.equipment_id}`));
  let room;
  let equipment;
  for (const listedRoom of rooms.data) {
    const detail = (await call(staff, 'GET', `/rooms/${listedRoom.id}`)).data;
    const suitable = detail.equipments?.find((item) => item.condition === 'GOOD'
      && !open.has(`${detail.id}:${item.equipment_id}`)
      && equipments.data.find((stock) => stock.id === item.equipment_id)?.stock_quantity > 0);
    if (suitable) { room = detail; equipment = suitable; break; }
  }
  if (!equipment) throw new Error('No room equipment available for integration checks');
  const roomStatus = room.status;
  const initialStock = equipments.data.find((item) => item.id === equipment.equipment_id)?.stock_quantity;

  const invalid = await call(staff, 'POST', '/maintenance', { room_id: room.id, equipment_record_id: equipment.id + 999999, severity: 'LOW', description: 'Invalid relationship check' });
  check('Invalid room/equipment relationship rejected', invalid.status === 400);
  const failedCreateView = await call(staff, 'GET', `/rooms/${room.id}`);
  check('Failed creation leaves equipment condition unchanged', failedCreateView.data.equipments.find((e) => e.id === equipment.id)?.condition === 'GOOD');

  const body = { room_id: room.id, equipment_record_id: equipment.id, severity: 'HIGH', description: 'Integration damage report' };
  const concurrent = await Promise.all([call(staff, 'POST', '/maintenance', body), call(staff, 'POST', '/maintenance', body)]);
  const created = concurrent.find((result) => result.status === 201);
  check('Concurrent duplicate reports create one ticket', concurrent.filter((result) => result.status === 201).length === 1 && concurrent.filter((result) => result.status === 409).length === 1);
  if (!created) throw new Error('No report was created; remaining workflow checks cannot run');
  const ticket = created.data;
  check('STAFF reports damaged equipment successfully', ticket.status === 'REPORTED' && ticket.reporter_id !== null && ticket.severity === 'HIGH');
  check('OWNER sees the newly created maintenance ticket', (await call(owner, 'GET', `/maintenance?status=REPORTED`)).data.some((item) => item.id === ticket.id));
  check('STAFF cannot approve a ticket', (await call(staff, 'POST', `/maintenance/${ticket.id}/approve`)).status === 403);
  check('STAFF cannot modify restricted repair costs', (await call(staff, 'POST', `/maintenance/${ticket.id}/estimate`, { cost: 1000 })).status === 403);
  check('Equipment cannot be detached while repair is unresolved', (await call(staff, 'DELETE', `/rooms/${room.id}/equipments/${equipment.id}`)).status === 409);
  check('Equipment cannot be marked GOOD before repair completion', (await call(staff, 'PATCH', `/rooms/${room.id}/equipments/${equipment.id}`, { condition: 'GOOD' })).status === 409);
  const roomAfterReport = await call(staff, 'GET', `/rooms/${room.id}`);
  check('Report marks equipment broken without changing room status', roomAfterReport.data.status === roomStatus && roomAfterReport.data.equipments.find((e) => e.id === equipment.id)?.condition === 'BROKEN');

  const { data: config } = await call(staff, 'GET', '/maintenance/config');
  await call(owner, 'POST', `/maintenance/${ticket.id}/estimate`, { cost: config.approval_limit + 1, used_from_stock: 1 });
  const approved = await call(owner, 'POST', `/maintenance/${ticket.id}/approve`);
  check('Owner can approve the repair estimate', approved.status === 200);
  check('STAFF can start approved repair', (await call(staff, 'POST', `/maintenance/${ticket.id}/start`)).status === 200);
  check('Completing a repair updates equipment condition to GOOD', (await call(staff, 'POST', `/maintenance/${ticket.id}/complete`)).status === 200 && (await call(staff, 'GET', `/rooms/${room.id}`)).data.equipments.find((e) => e.id === equipment.id)?.condition === 'GOOD');
  const stockAfter = (await call(staff, 'GET', '/equipments')).data.find((item) => item.id === equipment.equipment_id)?.stock_quantity;
  check('Completing a repair updates inventory correctly', initialStock > 0 && stockAfter === initialStock - 1);
  check('Completed tickets cannot be completed again', (await call(staff, 'POST', `/maintenance/${ticket.id}/complete`)).status === 409);
  check('Completed tickets cannot be marked unrepairable', (await call(owner, 'POST', `/maintenance/${ticket.id}/unrepairable`, { reason: 'Already repaired' })).status === 409);

  const secondReport = await call(staff, 'POST', '/maintenance', body);
  check('A new incident can be reported after repair completion', secondReport.status === 201);
  check('STAFF cannot decide that equipment is unrepairable', (await call(staff, 'POST', `/maintenance/${secondReport.data.id}/unrepairable`, { reason: 'No repair' })).status === 403);
  const declared = await call(owner, 'POST', `/rooms/${room.id}/equipments/${equipment.id}/unrepairable`, { reason: 'Compressor is irreparable' });
  check('OWNER can mark a broken item unrepairable with a reason', declared.status === 200);
  check('An unrepairable item cannot complete as a normal repair', (await call(staff, 'POST', `/maintenance/${secondReport.data.id}/complete`)).status === 409);
  const stockBeforeRemoval = (await call(staff, 'GET', '/equipments')).data.find((item) => item.id === equipment.equipment_id)?.stock_quantity;
  check('Confirmed unrepairable equipment can be detached', (await call(staff, 'DELETE', `/rooms/${room.id}/equipments/${equipment.id}`)).status === 200);
  const afterRemoval = await call(staff, 'GET', `/rooms/${room.id}`);
  check('Removal preserves room equipment history', afterRemoval.data.equipment_history.some((item) => item.id === equipment.id && item.condition === 'REMOVED' && item.removed_by));
  check('Removing unrepairable equipment does not return it to available stock', (await call(staff, 'GET', '/equipments')).data.find((item) => item.id === equipment.equipment_id)?.stock_quantity === stockBeforeRemoval);
  const disposal = { room_equipment_id: equipment.id, reason: 'End of service life', disposal_type: 'SCRAPPED', disposal_date: new Date().toISOString().slice(0, 10), disposal_value: 0, note: 'Integration check' };
  check('STAFF cannot create a disposal form', (await call(staff, 'POST', '/equipments/disposals', disposal)).status === 403);
  const createdDisposal = await call(owner, 'POST', '/equipments/disposals', disposal);
  check('OWNER can create a disposal form for a detached unrepairable item', createdDisposal.status === 201);
  check('STAFF cannot approve equipment disposal', (await call(staff, 'POST', `/equipments/disposals/${createdDisposal.data.id}/approve`)).status === 403);
  check('OWNER approval marks equipment DISPOSED', (await call(owner, 'POST', `/equipments/disposals/${createdDisposal.data.id}/approve`)).status === 200
    && (await call(staff, 'GET', `/rooms/${room.id}`)).data.equipment_history.some((item) => item.id === equipment.id && item.condition === 'DISPOSED'));
  check('A disposal cannot be approved twice', (await call(owner, 'POST', `/equipments/disposals/${createdDisposal.data.id}/approve`)).status === 409);
  const finalInventory = (await call(staff, 'GET', '/equipments')).data.find((item) => item.id === equipment.equipment_id);
  check('Inventory counts disposed items separately from available stock', finalInventory.disposed >= 1 && finalInventory.stock_quantity === stockBeforeRemoval);
  check('Disposed item remains in disposal history', (await call(owner, 'GET', '/equipments/disposals')).data.some((item) => item.id === createdDisposal.data.id && item.approved_by));

  console.log(`\nResult: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
