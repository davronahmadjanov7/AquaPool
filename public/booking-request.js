// Capture what the user reviewed. The server reads the current offer separately.
export function bookingRequest(slot,service,quantity=1) {
  return {
    slotId:slot.id,quantity,price:service.price,
    expected:{
      serviceId:service.id,start:slot.start,duration:service.duration,name:service.name,
      poolId:service.pool_id,poolName:service.pool_name,address:service.pool_address
    }
  };
}
