import { Interface } from 'ethers';

// ClarixAudit v1, pinned from clarix-contracts/abi/ClarixAudit.v1.json (forge inspect ClarixAudit abi). Copy it again
// only together with a new deployment and AUDIT_CONTRACT_ADDRESS; never edit it by hand.
export const CLARIX_AUDIT_V1_ABI = [
  {
    'type': 'constructor',
    'inputs': [
      {
        'name': 'recorder_',
        'type': 'address',
        'internalType': 'address'
      }
    ],
    'stateMutability': 'nonpayable'
  },
  {
    'type': 'function',
    'name': 'ALLOCATION_APPROVED',
    'inputs': [],
    'outputs': [
      {
        'name': '',
        'type': 'uint8',
        'internalType': 'uint8'
      }
    ],
    'stateMutability': 'view'
  },
  {
    'type': 'function',
    'name': 'MISSION_COMPLETED',
    'inputs': [],
    'outputs': [
      {
        'name': '',
        'type': 'uint8',
        'internalType': 'uint8'
      }
    ],
    'stateMutability': 'view'
  },
  {
    'type': 'function',
    'name': 'record',
    'inputs': [
      {
        'name': 'activityId',
        'type': 'bytes16',
        'internalType': 'bytes16'
      },
      {
        'name': 'eventType',
        'type': 'uint8',
        'internalType': 'uint8'
      },
      {
        'name': 'payloadHash',
        'type': 'bytes32',
        'internalType': 'bytes32'
      }
    ],
    'outputs': [],
    'stateMutability': 'nonpayable'
  },
  {
    'type': 'function',
    'name': 'recordedHash',
    'inputs': [
      {
        'name': 'activityId',
        'type': 'bytes16',
        'internalType': 'bytes16'
      },
      {
        'name': 'eventType',
        'type': 'uint8',
        'internalType': 'uint8'
      }
    ],
    'outputs': [
      {
        'name': '',
        'type': 'bytes32',
        'internalType': 'bytes32'
      }
    ],
    'stateMutability': 'view'
  },
  {
    'type': 'function',
    'name': 'recorder',
    'inputs': [],
    'outputs': [
      {
        'name': '',
        'type': 'address',
        'internalType': 'address'
      }
    ],
    'stateMutability': 'view'
  },
  {
    'type': 'event',
    'name': 'Recorded',
    'inputs': [
      {
        'name': 'activityId',
        'type': 'bytes16',
        'indexed': true,
        'internalType': 'bytes16'
      },
      {
        'name': 'eventType',
        'type': 'uint8',
        'indexed': true,
        'internalType': 'uint8'
      },
      {
        'name': 'payloadHash',
        'type': 'bytes32',
        'indexed': false,
        'internalType': 'bytes32'
      }
    ],
    'anonymous': false
  },
  {
    'type': 'error',
    'name': 'AlreadyRecorded',
    'inputs': [
      {
        'name': 'activityId',
        'type': 'bytes16',
        'internalType': 'bytes16'
      },
      {
        'name': 'eventType',
        'type': 'uint8',
        'internalType': 'uint8'
      }
    ]
  },
  {
    'type': 'error',
    'name': 'EmptyPayloadHash',
    'inputs': []
  },
  {
    'type': 'error',
    'name': 'NotRecorder',
    'inputs': []
  },
  {
    'type': 'error',
    'name': 'UnknownEventType',
    'inputs': [
      {
        'name': 'eventType',
        'type': 'uint8',
        'internalType': 'uint8'
      }
    ]
  },
  {
    'type': 'error',
    'name': 'ZeroRecorder',
    'inputs': []
  }
] as const;

export const clarixAuditInterface = new Interface(CLARIX_AUDIT_V1_ABI);
