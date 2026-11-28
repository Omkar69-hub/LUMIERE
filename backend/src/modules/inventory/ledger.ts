import type {Prisma} from '../../generated/prisma/client.js';
import {HttpError} from '../../middleware/http.js';
type Actor={id:string;name:string};
type Balance={id:string;stock:number;damagedStock:number};
type Meta={kind:string;reason:string;actor?:Actor;orderId?:string;orderItemId?:string};
export async function recordStock(tx:Prisma.TransactionClient,after:Balance,availableDelta:number,damagedDelta:number,meta:Meta){
 await tx.stockMovement.create({data:{variantId:after.id,kind:meta.kind,reason:meta.reason,availableDelta,damagedDelta,availableAfter:after.stock,damagedAfter:after.damagedStock,actorId:meta.actor?.id,actorName:meta.actor?.name,orderId:meta.orderId,orderItemId:meta.orderItemId}});
}
export async function lockStock(tx:Prisma.TransactionClient,id:string){
 await tx.$queryRaw`SELECT "id" FROM "ProductVariant" WHERE "id" = ${id} FOR UPDATE`;
 const row=await tx.productVariant.findUnique({where:{id}});
 if(!row)throw new HttpError(404,'Variant not found.');
 return row;
}
export async function moveStock(tx:Prisma.TransactionClient,before:Balance,availableDelta:number,damagedDelta:number,meta:Meta){
 const stock=before.stock+availableDelta,damagedStock=before.damagedStock+damagedDelta;
 if(stock<0||damagedStock<0||stock>1000000||damagedStock>1000000)throw new HttpError(409,'Stock adjustment exceeds available units or supported quantity.');
 const result=await tx.productVariant.updateMany({where:{id:before.id,stock:before.stock,damagedStock:before.damagedStock},data:{stock,damagedStock}});
 if(!result.count)throw new HttpError(409,'Stock changed. Refresh and retry.');
 await recordStock(tx,{id:before.id,stock,damagedStock},availableDelta,damagedDelta,meta);
}
