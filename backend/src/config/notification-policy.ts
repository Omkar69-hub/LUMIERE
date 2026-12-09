export function notificationTestEnvironmentAllowed(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return env.NODE_ENV === 'development' ||
    env.NODE_ENV === 'test';
}

export function assertNotificationStartupPolicy(
  env: NodeJS.ProcessEnv = process.env
): void {
  const testDeliveryEnabled =
    env.ORDER_EMAIL_TEST_ENABLED === 'true' ||
    env.ORDER_WHATSAPP_TEST_ENABLED === 'true';

  if (
    testDeliveryEnabled &&
    !notificationTestEnvironmentAllowed(env)
  ) {
    throw new Error(
      'Test notifications require development or test environment.'
    );
  }
}
