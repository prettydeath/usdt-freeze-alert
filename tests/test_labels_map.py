from freezewatch.labels import NETWORK_OF


def test_network_of_matches_wallet_attribution_slugs():
    # wallet-attribution file names (data/<network>.csv)
    assert NETWORK_OF["kaia"] == "klaytn"
    assert NETWORK_OF["hyper"] == "hyperliquid"
    assert NETWORK_OF["kava"] == "kava"
    assert NETWORK_OF["sol_usdc"] == NETWORK_OF["sol_usdt"] == "solana"
