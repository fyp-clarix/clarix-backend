import { Interface } from 'ethers';

// ClarixAnchor v2, pinned from clarix-contracts/abi/ClarixAnchor.v2.json (forge inspect ClarixAnchor abi). Copy it
// again only together with a new deployment and AUDIT_CONTRACT_ADDRESS; never edit it by hand.
export const CLARIX_ANCHOR_V2_ABI = [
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
    'name': 'anchor',
    'inputs': [
      {
        'name': 'batchNumber',
        'type': 'uint64',
        'internalType': 'uint64'
      },
      {
        'name': 'root',
        'type': 'bytes32',
        'internalType': 'bytes32'
      },
      {
        'name': 'leafCount',
        'type': 'uint32',
        'internalType': 'uint32'
      }
    ],
    'outputs': [],
    'stateMutability': 'nonpayable'
  },
  {
    'type': 'function',
    'name': 'leafCountOf',
    'inputs': [
      {
        'name': 'batchNumber',
        'type': 'uint64',
        'internalType': 'uint64'
      }
    ],
    'outputs': [
      {
        'name': '',
        'type': 'uint32',
        'internalType': 'uint32'
      }
    ],
    'stateMutability': 'view'
  },
  {
    'type': 'function',
    'name': 'nextBatch',
    'inputs': [],
    'outputs': [
      {
        'name': '',
        'type': 'uint64',
        'internalType': 'uint64'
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
    'type': 'function',
    'name': 'rootOf',
    'inputs': [
      {
        'name': 'batchNumber',
        'type': 'uint64',
        'internalType': 'uint64'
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
    'name': 'verify',
    'inputs': [
      {
        'name': 'batchNumber',
        'type': 'uint64',
        'internalType': 'uint64'
      },
      {
        'name': 'leaf',
        'type': 'bytes32',
        'internalType': 'bytes32'
      },
      {
        'name': 'proof',
        'type': 'bytes32[]',
        'internalType': 'bytes32[]'
      }
    ],
    'outputs': [
      {
        'name': '',
        'type': 'bool',
        'internalType': 'bool'
      }
    ],
    'stateMutability': 'view'
  },
  {
    'type': 'event',
    'name': 'Anchored',
    'inputs': [
      {
        'name': 'batchNumber',
        'type': 'uint64',
        'indexed': true,
        'internalType': 'uint64'
      },
      {
        'name': 'root',
        'type': 'bytes32',
        'indexed': false,
        'internalType': 'bytes32'
      },
      {
        'name': 'leafCount',
        'type': 'uint32',
        'indexed': false,
        'internalType': 'uint32'
      }
    ],
    'anonymous': false
  },
  {
    'type': 'error',
    'name': 'EmptyBatch',
    'inputs': []
  },
  {
    'type': 'error',
    'name': 'EmptyRoot',
    'inputs': []
  },
  {
    'type': 'error',
    'name': 'NotRecorder',
    'inputs': []
  },
  {
    'type': 'error',
    'name': 'OutOfOrder',
    'inputs': [
      {
        'name': 'expected',
        'type': 'uint64',
        'internalType': 'uint64'
      },
      {
        'name': 'given',
        'type': 'uint64',
        'internalType': 'uint64'
      }
    ]
  },
  {
    'type': 'error',
    'name': 'ZeroRecorder',
    'inputs': []
  }
] as const;

export const clarixAnchorInterface = new Interface(CLARIX_ANCHOR_V2_ABI);
