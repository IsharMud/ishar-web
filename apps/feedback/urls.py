from django.urls import path

from .views import (
    FeedbackActionView,
    FeedbackBulkActionView,
    FeedbackDashboardView,
    FeedbackDetailView,
)


urlpatterns = [
    path("", FeedbackDashboardView.as_view(), name="feedback"),
    path(
        "bulk/<str:action>/",
        FeedbackBulkActionView.as_view(),
        name="feedback_bulk",
    ),
    path("<int:pk>/", FeedbackDetailView.as_view(), name="feedback_detail"),
    path(
        "<int:pk>/<str:action>/",
        FeedbackActionView.as_view(),
        name="feedback_action",
    ),
]
