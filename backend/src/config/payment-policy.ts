export function paymentTestEnvironmentAllowed(
  env:NodeJS.ProcessEnv=process.env
):boolean {
  return env.NODE_ENV==='development' ||
    env.NODE_ENV==='test';
}

export function codTestEnabled(
  env:NodeJS.ProcessEnv=process.env
):boolean {
  return paymentTestEnvironmentAllowed(env) &&
    env.COD_TEST_ENABLED==='true';
}

export function assertPaymentStartupPolicy(
  env:NodeJS.ProcessEnv=process.env
):void {
  const flag=env.COD_TEST_ENABLED;

  if(flag!==undefined && flag!=='true' && flag!=='false'){
    throw new Error('Invalid COD test activation setting.');
  }

  if(flag==='true' && !paymentTestEnvironmentAllowed(env)){
    throw new Error('Test COD requires development or test environment.');
  }
}
