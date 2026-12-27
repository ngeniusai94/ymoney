jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }))

jest.mock('@react-native-firebase/messaging', () => ({
  getMessaging: jest.fn(() => ({})),
  hasPermission: jest.fn(),
  requestPermission: jest.fn(),
  getToken: jest.fn(),
  AuthorizationStatus: { AUTHORIZED: 1 },
}), { virtual: true })

import {
  getToken,
  hasPermission,
  requestPermission,
} from '@react-native-firebase/messaging'
import { handleAppPush } from './appPush'

const reply = jest.fn()
const request = { id: '12345678-1234-1234-1234-123456789abc' }

beforeEach(() => {
  jest.clearAllMocks()
  ;(hasPermission as jest.Mock).mockResolvedValue(1)
  ;(getToken as jest.Mock).mockResolvedValue('fcm-token')
})

test('PUSH_SYNC_TOKEN checks permission and returns the current token without prompting', async () => {
  await handleAppPush('PUSH_SYNC_TOKEN', request, reply)

  expect(requestPermission).not.toHaveBeenCalled()
  expect(reply).toHaveBeenCalledWith(request.id, {
    status: 'ok', token: 'fcm-token', permission: 'granted',
  }, 'PUSH_SYNC_TOKEN')
})

test('PUSH_REGISTER requests permission when it is missing', async () => {
  ;(hasPermission as jest.Mock).mockResolvedValue(0)
  ;(requestPermission as jest.Mock).mockResolvedValue(1)

  await handleAppPush('PUSH_REGISTER', request, reply)

  expect(requestPermission).toHaveBeenCalledTimes(1)
  expect(reply).toHaveBeenCalledWith(request.id, {
    status: 'ok', token: 'fcm-token', permission: 'granted',
  }, 'PUSH_REGISTER')
})

test('PUSH_SYNC_TOKEN does not issue a token when permission is absent', async () => {
  ;(hasPermission as jest.Mock).mockResolvedValue(0)

  await handleAppPush('PUSH_SYNC_TOKEN', request, reply)

  expect(getToken).not.toHaveBeenCalled()
  expect(reply).toHaveBeenCalledWith(request.id, {
    status: 'permission_denied', permission: 'denied',
  }, 'PUSH_SYNC_TOKEN')
})
