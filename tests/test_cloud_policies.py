import unittest
from cloud.aws_iot_policies import build_policies


class CloudPolicyTests(unittest.TestCase):
    def test_device_can_publish_and_backend_can_only_subscribe_and_receive(self):
        policies = build_policies("123456789012", "ap-south-1")
        publisher = policies["device-publisher"]["Statement"]
        subscriber = policies["backend-subscriber"]["Statement"]
        self.assertEqual([item["Action"] for item in publisher], ["iot:Connect", "iot:Publish"])
        self.assertEqual([item["Action"] for item in subscriber], ["iot:Connect", "iot:Subscribe", "iot:Receive"])
        self.assertTrue(subscriber[1]["Resource"].endswith(":topicfilter/deinsure/telemetry"))
        self.assertTrue(subscriber[2]["Resource"].endswith(":topic/deinsure/telemetry"))
        self.assertNotEqual(publisher[0]["Resource"], subscriber[0]["Resource"])
        self.assertNotIn("*", str(policies))

    def test_wildcard_or_cross_account_injection_is_refused(self):
        for overrides in ({"account": "*"}, {"region": "ap-south-1:*"}, {"topic": "deinsure/#"},
                          {"topic": "deinsure/*"}, {"device_client": "${iot:ClientId}"},
                          {"oracle_client": "ESP32_DeInsure_001"}):
            with self.subTest(overrides=overrides), self.assertRaises(ValueError):
                build_policies(**{"account": "123456789012", "region": "ap-south-1", **overrides})
